// server.js
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const axios = require("axios");
const multer = require("multer");
const FormData = require("form-data");
const OpenAI = require("openai");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

// قدّم الملفات الثابتة (ضع index.html في نفس المجلد)
app.use(express.static(__dirname));

// ========= مفاتيح البيئة =========
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

// ========= صفحة افتراضية =========
app.get("/", (_req, res) => {
  // لو اسم ملفك مختلف، عدّل السطر التالي
  res.sendFile(path.join(__dirname, "index.html"));
});

// ---------------------------------------------------------------------
// 1) ElevenLabs: جلب الأصوات
// ---------------------------------------------------------------------
app.get("/api/voices", async (_req, res) => {
  try {
    if (!ELEVENLABS_API_KEY) throw new Error("ELEVENLABS_API_KEY missing");
    const r = await axios.get("https://api.elevenlabs.io/v1/voices", {
      headers: { "xi-api-key": ELEVENLABS_API_KEY, "User-Agent": "Voice-Demo/1.0" },
      timeout: 12000,
    });
    const voices = (r.data?.voices || []).map(v => ({
      voice_id: v.voice_id,
      name: v.name,
    }));
    if (!voices.length) throw new Error("Empty voices list");
    res.json({ ok: true, voices });
  } catch (err) {
    console.error("❌ /api/voices:", err.message);
    // Fallback ثابت
    res.json({
      ok: false,
      fallback: true,
      voices: [
        { voice_id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel" },
        { voice_id: "EXAVITQu4vr4xnSDxMaL", name: "Bella" },
        { voice_id: "ErXwobaYiN019PkySvjV", name: "Antoni" },
        { voice_id: "MF3mGyEYCl7XYWbV9V6O", name: "Adam" },
        { voice_id: "pNInz6obpgDQGcFmaJgB", name: "Elli" },
      ],
      error: "Using fallback",
    });
  }
});

// ---------------------------------------------------------------------
// 2) ElevenLabs: نص → صوت (TTS)
// ---------------------------------------------------------------------
app.post("/api/tts", async (req, res) => {
  try {
    if (!ELEVENLABS_API_KEY) {
      return res.status(500).json({ ok: false, error: "ELEVENLABS_API_KEY missing" });
    }
    const {
      text,
      voice_id = "21m00Tcm4TlvDq8ikWAM",
      model_id = "eleven_multilingual_v2",
      voice_settings = { stability: 0.5, similarity_boost: 0.75 },
    } = req.body || {};

    if (!text || typeof text !== "string") {
      return res.status(400).json({ ok: false, error: "Text is required" });
    }
    if (text.length > 5000) {
      return res.status(413).json({ ok: false, error: "Max 5000 characters" });
    }

    const url = `https://api.elevenlabs.io/v1/text-to-speech/${voice_id}`;
    const r = await axios.post(
      url,
      { model_id, text, voice_settings },
      {
        headers: {
          "xi-api-key": ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        responseType: "arraybuffer",
        timeout: 30000,
      }
    );

    res.setHeader("Content-Type", "audio/mpeg");
    res.send(r.data);
  } catch (err) {
    console.error("❌ /api/tts:", err.response?.status, err.response?.data || err.message);
    res.status(500).json({ ok: false, error: "TTS failed" });
  }
});

// ---------------------------------------------------------------------
// 3) ElevenLabs: صوت → نص (STT)
// ---------------------------------------------------------------------
const upload = multer({ storage: multer.memoryStorage() });
app.post("/api/stt", upload.single("audio"), async (req, res) => {
  try {
    if (!ELEVENLABS_API_KEY) {
      return res.status(500).json({ ok: false, error: "ELEVENLABS_API_KEY missing" });
    }
    if (!req.file) return res.status(400).json({ ok: false, error: "Missing audio file" });

    const form = new FormData();
    form.append("file", req.file.buffer, {
      filename: "audio.webm",
      contentType: req.file.mimetype || "audio/webm",
    });
    form.append("model", "scribe_v1");

    const r = await axios.post("https://api.elevenlabs.io/v1/speech-to-text/convert", form, {
      headers: { ...form.getHeaders(), "xi-api-key": ELEVENLABS_API_KEY },
      timeout: 20000,
    });

    res.json({ ok: true, text: r.data?.text || "" });
  } catch (err) {
    console.error("❌ /api/stt:", err.message);
    res.status(500).json({ ok: false, error: "STT failed" });
  }
});

// ---------------------------------------------------------------------
// 4) OpenAI: توليد أسئلة (JSON)
// ---------------------------------------------------------------------
app.post("/api/generate", async (req, res) => {
  try {
    if (!openai) {
      return res.status(500).json({ ok: false, error: "OPENAI_API_KEY is missing" });
    }

    const {
      prompt = "",
      qtype = "mcq",
      difficulty = "medium",
      max = 6,
      lang = "ar",
    } = req.body || {};

    const system = `
أنت منشئ أسئلة ${qtype.toUpperCase()} محترف.
أعد فقط JSON ككائن يحتوي على المفتاح "items" وهو مصفوفة.
كل عنصر: { "question": string, "choices": string[], "correct_index": number, "explanation": string }
اللغة: ${lang}. الصعوبة: ${difficulty}. عدد العناصر: ${max}.
لا تضف أي نص خارج JSON.`;

    const r = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: String(prompt).slice(0, 2000) },
      ],
    });

    const content = r.choices?.[0]?.message?.content || "{}";
    let data = {};
    try { data = JSON.parse(content); } catch { data = {}; }
    let items = Array.isArray(data.items) ? data.items : [];

    if (items.length === 0) {
      items = Array.from({ length: Math.max(1, Math.min(20, Number(max) || 6)) }, (_, i) => ({
        question: `سؤال تجريبي (${i + 1})`,
        choices: ["خيار أ", "خيار ب", "خيار ج", "خيار د"],
        correct_index: 0,
        explanation: "",
      }));
    }

    res.json({ ok: true, items });
  } catch (err) {
    console.error("❌ /api/generate:", err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------------------------------------------------------------
// 5) OpenAI: توليد محتوى عرض تقديمي (Paragraphs-first)
//     - يكتب فقرات مقدمة/تحديات/نظرة مستقبلية/خاتمة (3–5 جُمل)
//     - يسمح بالتعداد فقط في أقسام Key Points / Implementation
//     - فلتر احتياطي يحوّل التعداد الزائد إلى فقرات
// ---------------------------------------------------------------------
// ================= 5) OpenAI: Presentation (title-only + APA refs) =================
app.post("/api/presentation", async (req, res) => {
  try {
    if (!openai) return res.status(500).json({ ok: false, error: "OPENAI_API_KEY is missing" });

    const {
      topic = "",
      lang = "en",
      style = "paragraphs-first",
      bulletsPerSlide = 4,
      maxSlides = 10
    } = req.body || {};

    if (!topic.trim()) return res.json({ ok: false, error: "topic required" });
    const mustParagraph = style === "paragraphs-first";

    const system = `
You are a senior presentation writer. Write in ${lang}.
Return PLAIN TEXT only (no code fences, no markdown).
Structure & rules:
- First line MUST be the final presentation title itself (NO 'Title:' label, no prefixes).
- Use clear section headings on their own lines exactly: 
Introduction
Body
Key Points (optional)
Implementation (optional)
Challenges (optional)
Future Outlook (optional)
Conclusion
References
- Write paragraphs (3–5 sentences) for Introduction, Challenges, Future Outlook, Conclusion.
- "Body" should be paragraphs; you may include ONE short bulleted list only if truly needed.
- Use bullet points ONLY inside "Key Points" or "Implementation" (keep each bullet short).
- End with a heading "References" and list 3–6 APA 7th style citations relevant to the topic, 
  one citation per line, plain text (no numbering or bullets).
- Keep sentences concise and slide-friendly.
`;

    const user = `
Topic: "${topic}"
Max slides: ${maxSlides}, Max bullets per slide: ${bulletsPerSlide}.
Write paragraphs first. Only add bullets in "Key Points / Implementation" if necessary.
Remember: the FIRST LINE is JUST the title text (no 'Title:' label).
Finish with a "References" section in APA 7th style.
`;

    const r = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.5,
      messages: [
        { role: "system", content: system },
        { role: "user",  content: user }
      ]
    });

    let aiText = (r.choices?.[0]?.message?.content || "").trim();

    // --- تنظيف سريع: لو بدأ بـ "Title:" احذفها ---
    aiText = stripTitleLabel(aiText);

    // --- لو خرج تعداد كثير، حوّله لفقرات (احتياطي) ---
    if (mustParagraph) {
      const lines = aiText.split(/\r?\n/);
      const bulletCount = lines.filter(l => /^\s*([\-\•\*]|\d+[\.\-\)])\s+/.test(l)).length;
      if (bulletCount / Math.max(lines.length, 1) > 0.5) {
        aiText = bulletsToParagraphs(aiText);
      }
    }

    // --- احتياطي: تأكّد وجود "References" عنواناً في النهاية ---
    if (!/\n?References\s*$/im.test(aiText) && !/^References\s*$/im.test(aiText)) {
      if (!/^\s*References\s*$/m.test(aiText)) {
        aiText += `\n\nReferences\n`; // سيملؤها الموديل عادة؛ هذا مجرد عنوان احتياطي
      }
    }

    return res.json({ ok: true, text: aiText });
  } catch (err) {
    console.error("❌ /api/presentation:", err.message);
    res.status(500).json({ ok: false, error: "generation failed" });
  }
});

// ===== Helpers =====
function stripTitleLabel(text) {
  const lines = text.split(/\r?\n/);
  if (!lines.length) return text;
  lines[0] = lines[0].replace(/^\s*(title|عنوان)\s*[:\-]\s*/i, "").trim();
  return lines.join("\n").trim();
}

function bulletsToParagraphs(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let buf = [];

  const isBullet = (l) => /^\s*([\-\•\*]|\d+[\.\-\)])\s+/.test(l);
  const strip = (l) => l.replace(/^\s*([\-\•\*]|\d+[\.\-\)])\s+/, "").trim();

  const flush = () => {
    if (!buf.length) return;
    const paragraph = buf.map(strip).join("; ") + ".";
    out.push(paragraph);
    buf = [];
  };

  for (const l of lines) {
    if (!l.trim()) { flush(); out.push(""); continue; }
    if (isBullet(l)) buf.push(l);
    else { flush(); out.push(l); }
  }
  flush();
  return out.join("\n");
}

// ---------------------------------------------------------------------
// تشغيل السيرفر
// ---------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
});
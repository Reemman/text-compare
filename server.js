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

// تقديم الملفات الثابتة (HTML, CSS, JS)
app.use(express.static(__dirname));

// ========= مفاتيح البيئة =========
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

// ========= الصفحة الرئيسية =========
app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// ---------------------------------------------------------------------
// 1) ElevenLabs: جلب الأصوات
// ---------------------------------------------------------------------
app.get("/api/voices", async (_req, res) => {
  try {
    if (!ELEVENLABS_API_KEY) throw new Error("ELEVENLABS_API_KEY missing");
    const r = await axios.get("https://api.elevenlabs.io/v1/voices", {
      headers: { "xi-api-key": ELEVENLABS_API_KEY },
      timeout: 12000,
    });
    const voices = (r.data?.voices || []).map(v => ({
      voice_id: v.voice_id,
      name: v.name,
    }));
    res.json({ ok: true, voices });
  } catch (err) {
    console.error("❌ /api/voices:", err.message);
    res.json({
      ok: false,
      fallback: true,
      voices: [
        { voice_id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel" },
        { voice_id: "EXAVITQu4vr4xnSDxMaL", name: "Bella" },
        { voice_id: "ErXwobaYiN019PkySvjV", name: "Antoni" },
        { voice_id: "MF3mGyEYCl7XYWbV9V6O", name: "Adam" },
      ],
    });
  }
});

// ---------------------------------------------------------------------
// 2) ElevenLabs: نص إلى صوت (TTS)
// ---------------------------------------------------------------------
app.post("/api/tts", async (req, res) => {
  try {
    const { text, voice_id = "21m00Tcm4TlvDq8ikWAM" } = req.body || {};
    if (!text) return res.status(400).json({ ok: false, error: "Text required" });

    const url = `https://api.elevenlabs.io/v1/text-to-speech/${voice_id}`;
    const r = await axios.post(
      url,
      { text },
      {
        headers: {
          "xi-api-key": ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        responseType: "arraybuffer",
      }
    );
    res.setHeader("Content-Type", "audio/mpeg");
    res.send(r.data);
  } catch (err) {
    console.error("❌ /api/tts:", err.message);
    res.status(500).json({ ok: false, error: "TTS failed" });
  }
});

// ---------------------------------------------------------------------
// 3) ElevenLabs: صوت إلى نص (STT)
// ---------------------------------------------------------------------
const upload = multer({ storage: multer.memoryStorage() });
app.post("/api/stt", upload.single("audio"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: "Missing file" });
    const form = new FormData();
    form.append("file", req.file.buffer, {
      filename: "audio.webm",
      contentType: req.file.mimetype,
    });
    form.append("model", "scribe_v1");

    const r = await axios.post("https://api.elevenlabs.io/v1/speech-to-text/convert", form, {
      headers: { ...form.getHeaders(), "xi-api-key": ELEVENLABS_API_KEY },
    });
    res.json({ ok: true, text: r.data?.text || "" });
  } catch (err) {
    console.error("❌ /api/stt:", err.message);
    res.status(500).json({ ok: false, error: "STT failed" });
  }
});

// ---------------------------------------------------------------------
// 4) OpenAI: إنشاء الأسئلة
// ---------------------------------------------------------------------
app.post("/api/generate", async (req, res) => {
  try {
    const { prompt = "", max = 6, lang = "ar" } = req.body || {};
    const r = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.3,
      messages: [
        {
          role: "system",
          content: `أنشئ أسئلة اختيار من متعدد باللغة ${lang} بتنسيق JSON فقط.`,
        },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
    });
    res.json({ ok: true, data: r.choices?.[0]?.message?.content || "{}" });
  } catch (err) {
    console.error("❌ /api/generate:", err.message);
    res.status(500).json({ ok: false, error: "Generation failed" });
  }
});

// ---------------------------------------------------------------------
// تشغيل السيرفر
// ---------------------------------------------------------------------
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
});
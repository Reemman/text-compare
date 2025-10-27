# backend/utils.py
import os, re, numpy as np
from collections import Counter
from sentence_transformers import SentenceTransformer, util
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from PyPDF2 import PdfReader
import docx
import openai

# استخدام مفتاح OpenAI من ملف .env
openai.api_key = os.getenv("OPENAI_API_KEY")

# تحميل نموذج SBERT متعدد اللغات
sbert_model = SentenceTransformer("paraphrase-multilingual-MiniLM-L12-v2")


# ========== استخراج النص من الملفات ==========
def extract_text_from_file(filepath: str) -> str:
    if not filepath:
        return ""
    p = str(filepath)
    try:
        if p.endswith(".txt"):
            with open(p, "r", encoding="utf-8", errors="ignore") as f:
                return f.read()
        elif p.endswith(".docx"):
            d = docx.Document(p)
            return "\n".join(par.text for par in d.paragraphs)
        elif p.endswith(".pdf"):
            reader = PdfReader(p)
            return "\n".join((pg.extract_text() or "") for pg in reader.pages)
    except Exception as e:
        return f"(Failed to extract text — {e})"
    return ""


# ========== دوال التحليل ==========
def clean_words(t: str):
    return re.findall(r"[A-Za-z\u0600-\u06FF]+", t.lower())

def split_sentences(text: str):
    return [s.strip() for s in re.split(r'[.!؟?\n]+', text) if s.strip()]

def avg_sentence_len(text: str):
    sents = split_sentences(text)
    lens  = [len(clean_words(s)) for s in sents if clean_words(s)]
    return float(np.mean(lens)) if lens else 0.0

def type_token_ratio(words):
    return (len(set(words))/len(words)) if words else 0.0

def ngram_repetition(words, n=3):
    if len(words) < n: return 0.0
    grams = [tuple(words[i:i+n]) for i in range(len(words)-n+1)]
    c = Counter(grams)
    return max(c.values())/len(grams)

def text_stats(text: str):
    w = clean_words(text); s = split_sentences(text)
    return {
        "عدد الكلمات": len(w),
        "عدد الجمل": len(s),
        "متوسط طول الجملة": round(avg_sentence_len(text), 1),
        "تنوع المفردات (TTR)": round(type_token_ratio(w), 3),
        "تكرار 3-gram": round(ngram_repetition(w, 3), 3),
    }


# ========== حساب التشابه ==========
def similarity_tfidf(a: str, b: str) -> float:
    v = TfidfVectorizer(token_pattern=r"[A-Za-z\u0600-\u06FF]+")
    M = v.fit_transform([a, b])
    return float(cosine_similarity(M[0:1], M[1:2])[0][0])

def similarity_sbert(a: str, b: str) -> float:
    e1, e2 = sbert_model.encode([a, b], convert_to_tensor=True)
    return float(util.cos_sim(e1, e2).item())


# ========== تقرير المقارنة ==========
def full_analysis_ar(text1: str, text2: str):
    stats1, stats2 = text_stats(text1), text_stats(text2)
    tfidf_sim  = similarity_tfidf(text1, text2) if (text1 and text2) else 0.0
    sbert_sim  = similarity_sbert(text1, text2) if (text1 and text2) else 0.0
    overall    = (tfidf_sim + sbert_sim) / 2.0 if (text1 and text2) else 0.0

    return f"""## 📊 تقرير المقارنة

**نسبة التشابه الإجمالية (تقريبية): {overall*100:.1f}%**

- تشابه الكلمات (TF-IDF): {tfidf_sim*100:.1f}%
- تشابه المعاني (SBERT): {sbert_sim*100:.1f}%

### 📝 النص الأول
- عدد الكلمات: {stats1['عدد الكلمات']}
- عدد الجمل: {stats1['عدد الجمل']}
- متوسط طول الجملة: {stats1['متوسط طول الجملة']}
- تنوع المفردات (TTR): {stats1['تنوع المفردات (TTR)']*100:.1f}%
- تكرار 3-gram: {stats1['تكرار 3-gram']*100:.1f}%

### 📝 النص الثاني
- عدد الكلمات: {stats2['عدد الكلمات']}
- عدد الجمل: {stats2['عدد الجمل']}
- متوسط طول الجملة: {stats2['متوسط طول الجملة']}
- تنوع المفردات (TTR): {stats2['تنوع المفردات (TTR)']*100:.1f}%
- تكرار 3-gram: {stats2['تكرار 3-gram']*100:.1f}%
"""


# ========== تحليل القارئ (بالإنجليزية) ==========
def _persona_prompt(role_instruction: str, text_label: str, text_body: str):
    return (
        f"{role_instruction}\n"
        f"Analyze the following passage in 3–5 concise bullet points in English. "
        f"Be specific, clear, and avoid mentioning AI or models.\n\n"
        f"---\n[{text_label}]\n{text_body}\n---"
    )

def _call_openai_en(prompt: str, model="gpt-4o-mini", temperature=0.2):
    try:
        resp = openai.ChatCompletion.create(
            model=model,
            messages=[{"role":"user","content":prompt}],
            temperature=temperature,
        )
        return resp.choices[0].message.content.strip()
    except Exception as e:
        return f"(Failed to generate analysis — {e})"

def multi_persona_feedback_en(text1: str, text2: str):
    personas = {
        "Student Perspective": (
            "You are a university student. Summarize the main idea, note unclear parts, "
            "and propose two suggestions to improve clarity."
        ),
        "Academic Review": (
            "You are an academic reviewer. Evaluate accuracy, logic, and coherence, "
            "and give actionable improvements."
        ),
        "Executive Brief": (
            "You are briefing a decision-maker. Summarize impact, risks, and suggest 2–3 practical next steps."
        ),
    }
    out = []
    for role, inst in personas.items():
        p1 = _call_openai_en(_persona_prompt(inst, "Text A", text1)) if text1 else "(No text)"
        p2 = _call_openai_en(_persona_prompt(inst, "Text B", text2)) if text2 else "(No text)"
        out.append(f"### {role}\n**Text A**\n{p1}\n\n**Text B**\n{p2}")
    return "\n\n".join(out)
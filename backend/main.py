# backend/main.py
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from utils import extract_text_from_file, full_analysis_ar, multi_persona_feedback_en
import tempfile, os

app = FastAPI(title="Text Comparison API")

# السماح بالاتصال من الواجهة (HTML)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # لو بتقصرها لاحقاً حط رابط موقعك فقط
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.post("/api/compare")
async def compare_api(
    txt1: str = Form(default=""),
    txt2: str = Form(default=""),
    file1: UploadFile = File(default=None),
    file2: UploadFile = File(default=None),
):
    # استخراج النصوص
    text1, text2 = txt1.strip(), txt2.strip()

    if not text1 and file1:
        with tempfile.NamedTemporaryFile(delete=False) as tmp:
            tmp.write(await file1.read())
            tmp.flush()
            text1 = extract_text_from_file(tmp.name)
            os.unlink(tmp.name)

    if not text2 and file2:
        with tempfile.NamedTemporaryFile(delete=False) as tmp:
            tmp.write(await file2.read())
            tmp.flush()
            text2 = extract_text_from_file(tmp.name)
            os.unlink(tmp.name)

    # توليد التقرير
    report_md = full_analysis_ar(text1, text2)
    reader_md = multi_persona_feedback_en(text1, text2)

    return JSONResponse({
        "report_md": report_md,
        "reader_md": reader_md
    })


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
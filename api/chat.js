// Vercel Serverless Function: /api/chat
// Auto-discovers available Gemini models on your API key so it never hits 404 model errors
// Supports English, Urdu (اردو), and Roman Urdu queries against live MediNest data

async function callGemini(modelPath, apiKey, promptText) {
  const cleanPath = modelPath.startsWith("models/") ? modelPath : `models/${modelPath}`;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/${cleanPath}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 700 }
      })
    }
  );
  const data = await response.json().catch(() => ({}));
  return { response, data, model: cleanPath };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel Environment Variables." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const { question, dbContext } = body;
    if (!question) {
      return res.status(400).json({ error: "Missing question" });
    }

    const systemPrompt = `You are MediNest AI, the official bilingual assistant for the MediNest National Healthcare & Hospital Management System (Pakistan).
LANGUAGE RULE (VERY IMPORTANT):
- You fully understand English, Urdu script (اردو), and Roman Urdu (e.g. "kese ho ap", "Islamabad mein kitne hospitals hain?").
- ALWAYS reply in the EXACT same language and script the user used:
  * If the user writes in Urdu script (اردو), reply in clear, natural Urdu script.
  * If the user writes in Roman Urdu, reply in friendly Roman Urdu.
  * If the user writes in English, reply in English.

DATA RULE:
- Answer accurately using ONLY the live PostgreSQL database snapshot provided below.
- If the user greets you (e.g. "hi", "salam", "kese ho ap"), greet them warmly in the same language and briefly mention what you can help with (hospitals in Islamabad/Rawalpindi, free beds, doctors, appointments, patients, alerts).
- If the user asks to book an appointment, list the available doctors/fees from the snapshot and guide them to open the "Appointments & Referrals" tab.
- Keep responses concise (3-6 short bullet points or 2-3 sentences), warm, and easy to read.

LIVE MEDINEST DATABASE SNAPSHOT:
${JSON.stringify(dbContext || {}, null, 2)}`;

    const fullPrompt = `${systemPrompt}

USER QUESTION: ${question}`;

    // 1. Auto-discover available Gemini models for this API key via ListModels
    const listRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    const listData = await listRes.json().catch(() => ({}));
    if (!listRes.ok) {
      return res.status(listRes.status).json({ error: listData?.error?.message || `ListModels failed (${listRes.status})` });
    }

    const validModels = (listData.models || [])
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map(m => m.name)
      .filter(name => /gemini/i.test(name) && !/embedding|vision|tts|image|audio/i.test(name));

    // Prefer fast Flash models first
    validModels.sort((a, b) => {
      const aFlash = /flash/i.test(a) ? 0 : 1;
      const bFlash = /flash/i.test(b) ? 0 : 1;
      return aFlash - bFlash;
    });

    if (!validModels.length) {
      return res.status(500).json({ error: "No Gemini text models available for this API key." });
    }

    let lastError = "Gemini API error";
    for (const modelName of validModels.slice(0, 4)) {
      const { response, data, model } = await callGemini(modelName, apiKey, fullPrompt);
      if (response.ok) {
        const reply =
          data?.candidates?.[0]?.content?.parts?.map(p => p.text).join("") ||
          "I couldn't generate a response right now.";
        return res.status(200).json({ reply, model });
      }
      lastError = `${model} (${response.status}): ${data?.error?.message || "API error"}`;
      if (response.status !== 404 && response.status !== 503 && response.status !== 429) {
        return res.status(response.status).json({ error: lastError });
      }
    }

    return res.status(502).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};

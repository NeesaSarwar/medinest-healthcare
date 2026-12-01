// Vercel Serverless Function: /api/chat
// Connects MediNest floating chatbot to Google Gemini using process.env.GEMINI_API_KEY
// Supports English, Urdu (اردو), and Roman Urdu queries against live MediNest data

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel Environment Variables (add it in Settings → Environment Variables and redeploy)." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const { question, dbContext } = body;
    if (!question) {
      return res.status(400).json({ error: "Missing question" });
    }

    const systemPrompt = `You are MediNest AI, the official bilingual assistant for the MediNest National Healthcare & Hospital Management System (Pakistan).
LANGUAGE RULE (VERY IMPORTANT):
- You fully understand English, Urdu script (اردو), and Roman Urdu (e.g. "Islamabad mein kitne hospitals hain?").
- ALWAYS reply in the EXACT same language and script the user used:
  * If the user writes in Urdu script (اردو), reply in clear, natural Urdu script.
  * If the user writes in Roman Urdu, reply in friendly Roman Urdu.
  * If the user writes in English, reply in English.

DATA RULE:
- Answer accurately using ONLY the live PostgreSQL database snapshot provided below.
- If the user greets you (e.g. "hi", "salam"), greet them warmly and briefly mention what you can help with (hospitals in Islamabad/Rawalpindi, free beds, doctors, appointments, patients, alerts).
- If the user asks to book an appointment, list the available doctors/fees from the snapshot and guide them to open the "Appointments & Referrals" tab.
- Keep responses concise (3-6 short bullet points or 2-3 sentences), warm, and easy to read.

LIVE MEDINEST DATABASE SNAPSHOT:
${JSON.stringify(dbContext || {}, null, 2)}`;

    const models = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"];
    let lastError = "Gemini API error";

    for (const model of models) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: `${systemPrompt}\n\nUSER QUESTION: ${question}` }]
              }
            ],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: 700
            }
          })
        }
      );

      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        const reply =
          data?.candidates?.[0]?.content?.parts?.map(p => p.text).join("") ||
          "I couldn't generate a response right now.";
        return res.status(200).json({ reply, model });
      }

      lastError = `${model} (${response.status}): ${data?.error?.message || "API error"}`;
      // Only try next model if this model wasn't found / unavailable
      if (response.status !== 404 && response.status !== 503) {
        return res.status(response.status).json({ error: lastError });
      }
    }

    return res.status(502).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};

// Vercel Serverless Function: /api/chat
// Connects MediNest floating chatbot to Google Gemini using process.env.GEMINI_API_KEY

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is not configured in Vercel Environment Variables." });
  }

  try {
    const { question, dbContext } = req.body || {};
    if (!question) {
      return res.status(400).json({ error: "Missing question" });
    }

    const systemPrompt = `You are MediNest AI, the official assistant for the MediNest National Healthcare & Hospital Management System (Pakistan).
Answer the user's question concisely, clearly, and accurately using ONLY the live PostgreSQL database snapshot provided below.
If a user asks about hospitals in Islamabad or Rawalpindi, list the matching hospitals with their area, ownership, care level, phone, and bed availability.
Keep responses concise (3-6 short bullet points or 2-3 sentences), friendly, and formatted in clean plain text or simple bullet points.

LIVE MEDINEST DATABASE SNAPSHOT:
${JSON.stringify(dbContext || {}, null, 2)}`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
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
            maxOutputTokens: 500
          }
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({ error: data.error?.message || "Gemini API error" });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.map(p => p.text).join("") ||
      "I couldn't generate a response right now.";

    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
}

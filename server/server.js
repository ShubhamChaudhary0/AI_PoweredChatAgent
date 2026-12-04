import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { GoogleGenerativeAI } from '@google/generative-ai';

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load server/.env reliably even when started from the repository root (`npm start`)
dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const clientDistPath = path.join(__dirname, '../client/dist');
app.use(express.static(clientDistPath));

const DEFAULT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
];

const MODEL_CANDIDATES = [
  ...new Set(
    [process.env.GEMINI_MODEL?.trim(), ...DEFAULT_MODELS].filter(Boolean)
  ),
];

const CURRENT_AFFAIRS_REGEX =
  /\b(current\s*affairs?|news|latest|today|yesterday|this\s+week|this\s+month|recent|headlines?|2025|2026|happening|world\s+update)\b/i;

const sanitizeErrorMessage = (error) => {
  const raw = error?.message || 'Unknown Gemini error';
  return raw.replace(/key=[^&\s]+/gi, 'key=***').slice(0, 240);
};

const isGeoBlockedError = (error) => {
  const msg = error?.message || '';
  return /location is not supported/i.test(msg);
};
const isAuthError = (error) => {
  const msg = error?.message || '';
  return (
    error?.status === 401 ||
    error?.status === 403 ||
    /API_KEY_INVALID|API key not valid|API key expired|PERMISSION_DENIED/i.test(msg)
  );
};
const decodeXmlEntities = (value) =>
  value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

/**
 * Fetch recent world/topic headlines from Google News RSS when a query asks about
 * current affairs or recent news, returning [] on timeout or network failure.
 */
const fetchLiveHeadlines = async (query) => {
  try {
    const isGeneralWorldNews = /\b(world|global|current\s*affairs?|headlines?|news\s+today)\b/i.test(query);
    const rssUrl = isGeneralWorldNews
      ? 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en'
      : `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

    const response = await fetch(rssUrl, {
      signal: AbortSignal.timeout(3500),
      headers: { 'User-Agent': 'AI-Chatbot/1.0' },
    });

    if (!response.ok) return [];
    const xml = await response.text();
    const items = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let match;

    while ((match = itemRegex.exec(xml)) !== null && items.length < 8) {
      const block = match[1];
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      if (titleMatch) {
        const title = decodeXmlEntities(titleMatch[1]);
        const pubDate = dateMatch ? decodeXmlEntities(dateMatch[1]) : '';
        items.push(pubDate ? `${title} (${pubDate})` : title);
      }
    }

    return items;
  } catch {
    return [];
  }
};

/**
 * Convert frontend message history into Gemini `contents` ensuring the sequence
 * starts with a `user` turn and contains only non-empty text parts.
 */
const buildContents = (history, currentMessage, liveHeadlines) => {
  const contents = [];

  if (Array.isArray(history)) {
    for (const item of history.slice(-12)) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
      const role = item.sender === 'user' ? 'user' : 'model';

      // Gemini conversation history must begin with a user message
      if (contents.length === 0 && role !== 'user') continue;

      const prev = contents[contents.length - 1];
      if (prev && prev.role === role) {
        prev.parts[0].text += `\n${item.text.trim()}`;
      } else {
        contents.push({
          role,
          parts: [{ text: item.text.trim() }],
        });
      }
    }
  }

  let userPrompt = currentMessage.trim();
  if (liveHeadlines.length > 0) {
    const today = new Date().toISOString().split('T')[0];
    userPrompt = `${userPrompt}\n\n[Live news context fetched on ${today} — use these recent headlines if relevant to answer accurately:]\n${liveHeadlines
      .map((headline, idx) => `${idx + 1}. ${headline}`)
      .join('\n')}`;
  }

  const last = contents[contents.length - 1];
  if (last && last.role === 'user') {
    last.parts[0].text += `\n${userPrompt}`;
  } else {
    contents.push({
      role: 'user',
      parts: [{ text: userPrompt }],
    });
  }

  return contents;
};

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.post('/api/chat', async (req, res) => {
  const { message, history } = req.body;

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'A non-empty text message is required.' });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim().replace(/^['"]|['"]$/g, '');
  if (!apiKey) {
    console.error('GEMINI_API_KEY is missing in environment.');
    return res.status(500).json({
      error: 'Server configuration error: GEMINI_API_KEY is not set.',
    });
  }

  const today = new Date().toISOString().split('T')[0];
  const systemInstruction = `You are a helpful, knowledgeable, and versatile AI assistant. Current date: ${today}.
Answer any question the user asks on any topic — general knowledge, everyday questions, science, history, math, programming, writing, advice, current affairs, or casual conversation — accurately, clearly, and naturally in the user's preferred language (English, Hindi, Hinglish, etc.).
When writing code, format it cleanly using fenced Markdown code blocks with language tags.`;

  const needsLiveNews = CURRENT_AFFAIRS_REGEX.test(message);
  const liveHeadlines = needsLiveNews ? await fetchLiveHeadlines(message) : [];
  const contents = buildContents(history, message, liveHeadlines);

  const genAI = new GoogleGenerativeAI(apiKey);
  const attempts = [];

  for (const modelName of MODEL_CANDIDATES) {
    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        systemInstruction,
      });

      const result = await model.generateContent({
        contents,
        generationConfig: {
          temperature: 0.7,
        },
      });

      const reply = result.response.text();
      if (reply && reply.trim()) {
        return res.json({ reply, model: modelName });
      }
      attempts.push({ model: modelName, status: 502, message: 'Empty response' });
    } catch (error) {
      const sanitized = sanitizeErrorMessage(error);
      console.error(`Gemini API error (${modelName}):`, error.message);
      attempts.push({
        model: modelName,
        status: error?.status || 502,
        message: sanitized,
      });
      if (isAuthError(error)) {
        return res.status(502).json({
          error: `Gemini API key error: ${sanitized}. Update GEMINI_API_KEY in server/.env or Render Environment Variables.`,
        });
      }
      if (isGeoBlockedError(error)) {
        return res.status(502).json({
          error:
            'Gemini API blocked this server region ("User location is not supported"). Redeploy your Render service in a US (Oregon/Ohio) or Singapore region, or run locally.',
        });
      }
    }
  }

  const allRateLimited =
    attempts.length > 0 && attempts.every((a) => a.status === 429);
  const firstAttempt = attempts[0];
  const statusCode = allRateLimited ? 429 : 502;
  return res.status(statusCode).json({
    error: allRateLimited
      ? 'AI rate limit reached on all available models. Please wait a moment and try again.'
      : `Unable to get a response from Gemini (${firstAttempt ? `${firstAttempt.model}: ${firstAttempt.message}` : 'unknown error'}).`,
  });
});

app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(clientDistPath, 'index.html'));
});

const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(
    `Chatbot server listening on port ${port} (Gemini configured: ${Boolean(process.env.GEMINI_API_KEY)})`
  );
});

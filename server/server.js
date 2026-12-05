import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import OpenAI from 'openai';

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

const OPENAI_DEFAULT_MODELS = ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'];
const GROQ_DEFAULT_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];

const CURRENT_AFFAIRS_REGEX =
  /\b(current\s*affairs?|news|latest|today|yesterday|this\s+week|this\s+month|recent|headlines?|2025|2026|happening|world\s+update)\b/i;

const sanitizeErrorMessage = (error) => {
  const raw = error?.message || 'Unknown AI provider error';
  return raw.replace(/(?:gsk|sk)[_-][A-Za-z0-9_-]+/gi, '***').slice(0, 240);
};

const isAuthError = (error) => {
  const status = error?.status;
  const code = error?.code || '';
  return (
    status === 401 ||
    status === 403 ||
    code === 'invalid_api_key' ||
    /incorrect api key|invalid api key|authentication/i.test(error?.message || '')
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
 * Convert frontend message history into OpenAI Chat Completions messages array.
 */
const buildMessages = (systemInstruction, history, currentMessage, liveHeadlines) => {
  const messages = [{ role: 'system', content: systemInstruction }];

  if (Array.isArray(history)) {
    for (const item of history.slice(-12)) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
      messages.push({
        role: item.sender === 'user' ? 'user' : 'assistant',
        content: item.text.trim(),
      });
    }
  }

  let userPrompt = currentMessage.trim();
  if (liveHeadlines.length > 0) {
    const today = new Date().toISOString().split('T')[0];
    userPrompt = `${userPrompt}\n\n[Live news context fetched on ${today} — use these recent headlines if relevant to answer accurately:]\n${liveHeadlines
      .map((headline, idx) => `${idx + 1}. ${headline}`)
      .join('\n')}`;
  }

  messages.push({ role: 'user', content: userPrompt });
  return messages;
};

const resolveProviderConfig = () => {
  const apiKey = (process.env.OPENAI_API_KEY || process.env.GROQ_API_KEY || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  const customBaseUrl = process.env.OPENAI_BASE_URL?.trim();
  const isGroq =
    apiKey.startsWith('gsk_') ||
    Boolean(process.env.GROQ_API_KEY?.trim() && !process.env.OPENAI_API_KEY?.trim()) ||
    Boolean(customBaseUrl && /groq\.com/i.test(customBaseUrl));
  const baseURL = customBaseUrl || (isGroq ? 'https://api.groq.com/openai/v1' : undefined);
  const defaultModels = isGroq ? GROQ_DEFAULT_MODELS : OPENAI_DEFAULT_MODELS;
  const modelCandidates = [
    ...new Set([process.env.OPENAI_MODEL?.trim(), ...defaultModels].filter(Boolean)),
  ];

  return {
    apiKey,
    provider: isGroq ? 'groq' : 'openai',
    baseURL,
    modelCandidates,
  };
};

app.get('/api/health', (req, res) => {
  const { apiKey, provider } = resolveProviderConfig();
  res.json({
    status: 'ok',
    provider,
    aiConfigured: Boolean(apiKey),
  });
});

app.post('/api/chat', async (req, res) => {
  const { message, history } = req.body;

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'A non-empty text message is required.' });
  }

  const { apiKey, baseURL, modelCandidates } = resolveProviderConfig();
  if (!apiKey) {
    console.error('OPENAI_API_KEY / GROQ_API_KEY is missing in environment.');
    return res.status(500).json({
      error: 'Server configuration error: OPENAI_API_KEY (or GROQ_API_KEY) is not set. Add it to server/.env or Render Environment Variables.',
    });
  }

  const today = new Date().toISOString().split('T')[0];
  const systemInstruction = `You are a helpful, knowledgeable, and versatile AI assistant. Current date: ${today}.
Answer any question the user asks on any topic — general knowledge, everyday questions, science, history, math, programming, writing, advice, current affairs, or casual conversation — accurately, clearly, and naturally in the user's preferred language (English, Hindi, Hinglish, etc.).
When writing code, format it cleanly using fenced Markdown code blocks with language tags.`;

  const needsLiveNews = CURRENT_AFFAIRS_REGEX.test(message);
  const liveHeadlines = needsLiveNews ? await fetchLiveHeadlines(message) : [];
  const messages = buildMessages(systemInstruction, history, message, liveHeadlines);

  const client = new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
  });

  const attempts = [];

  for (const modelName of modelCandidates) {
    try {
      const completion = await client.chat.completions.create({
        model: modelName,
        messages,
        temperature: 0.7,
      });

      const reply = completion.choices?.[0]?.message?.content;
      if (reply && reply.trim()) {
        return res.json({ reply, model: modelName });
      }
      attempts.push({ model: modelName, status: 502, message: 'Empty response' });
    } catch (error) {
      const sanitized = sanitizeErrorMessage(error);
      console.error(`OpenAI API error (${modelName}):`, error.message);
      attempts.push({
        model: modelName,
        status: error?.status || 502,
        message: sanitized,
      });
      if (isAuthError(error)) {
        return res.status(502).json({
          error: `OpenAI API key error: ${sanitized}. Update OPENAI_API_KEY in server/.env or Render Environment Variables.`,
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
      ? 'OpenAI rate limit or quota exceeded. Please check your OpenAI billing/quota or wait and try again.'
      : `Unable to get a response from OpenAI (${firstAttempt ? `${firstAttempt.model}: ${firstAttempt.message}` : 'unknown error'}).`,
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
  const { apiKey, provider } = resolveProviderConfig();
  console.log(
    `Chatbot server listening on port ${port} (Provider: ${provider}, configured: ${Boolean(apiKey)})`
  );
});

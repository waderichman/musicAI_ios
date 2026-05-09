import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = process.cwd();
const port = Number(process.env.PORT || 8787);
const openAiKey = process.env.OPENAI_API_KEY;
const apiframeKey = process.env.APIFRAME_API_KEY;
const textModel = process.env.OPENAI_MODEL || "gpt-5.2";
const ttsModel = process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

const compositionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string" },
    mood: { type: "string" },
    subtitle: { type: "string" },
    vibe: { type: "string" },
    tempo: { type: "integer", minimum: 70, maximum: 150 },
    key: { type: "string", enum: ["C Major", "D Major", "E Minor", "G Major", "A Minor", "F Major"] },
    scale: { type: "string", enum: ["major", "minor", "pentatonic"] },
    leadInstrument: { type: "string", enum: ["glass", "warm", "pulse", "choir"] },
    drumStyle: { type: "string", enum: ["soft", "pop", "club", "none"] },
    chordProgression: {
      type: "array",
      minItems: 4,
      maxItems: 8,
      items: { type: "string" },
    },
    melody: {
      type: "array",
      minItems: 12,
      maxItems: 32,
      items: { type: "integer", minimum: 0, maximum: 7 },
    },
    lyrics: { type: "string", minLength: 900, maxLength: 3200 },
    vocalHook: { type: "string" },
  },
  required: [
    "title",
    "mood",
    "subtitle",
    "vibe",
    "tempo",
    "key",
    "scale",
    "leadInstrument",
    "drumStyle",
    "chordProgression",
    "melody",
    "lyrics",
    "vocalHook"
  ],
};

createServer(async (request, response) => {
  try {
    setCorsHeaders(response);
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const url = new URL(request.url, `http://${request.headers.host}`);

    if (request.method === "POST" && url.pathname === "/api/song") {
      const body = await readJson(request);
      const song = await createAiSong(body);
      return sendJson(response, 200, song);
    }

    if (request.method === "POST" && url.pathname === "/api/vocal") {
      const body = await readJson(request);
      const vocal = await createAiVocal(body);
      return sendJson(response, 200, vocal);
    }

    if (request.method === "POST" && url.pathname === "/api/suno") {
      const body = await readJson(request);
      const job = await createSunoSong(body);
      return sendJson(response, 202, job);
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/suno/")) {
      const jobId = url.pathname.split("/").pop();
      const job = await getSunoJob(jobId);
      return sendJson(response, 200, job);
    }

    if (request.method !== "GET") {
      return sendJson(response, 405, { error: "Method not allowed" });
    }

    await serveStatic(url.pathname, response);
  } catch (error) {
    console.error(error);
    sendJson(response, 500, { error: "Server error", detail: error.message });
  }
}).listen(port, () => {
  console.log(`PhotoSong is running at http://localhost:${port}`);
  if (!openAiKey) {
    console.log("Set OPENAI_API_KEY to enable AI photo composition and vocal audio.");
  }
  if (!apiframeKey) {
    console.log("Set APIFRAME_API_KEY to enable sung Suno tracks through Apiframe.");
  }
});

async function readJson(request) {
  let raw = "";
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 12_000_000) throw new Error("Request body is too large.");
  }
  return JSON.parse(raw || "{}");
}

async function createAiSong(body) {
  if (!openAiKey) {
    return {
      aiEnabled: false,
      error: "OPENAI_API_KEY is not set. Using the on-device composer.",
    };
  }

  const image = String(body.image || "");
  const stats = body.stats || {};
  if (!image.startsWith("data:image/")) {
    throw new Error("Expected a data URL image.");
  }

  const apiResponse = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openAiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: textModel,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text:
                "Look at this photo and compose a complete original song blueprint inspired by it. " +
                "Write enough lyrics for a 1-3 minute sung track: include labeled sections like [Verse 1], [Chorus], [Verse 2], [Bridge], and a final [Chorus]. " +
                "Use 24-48 lyric lines total, with a memorable repeated chorus and no artist imitation. " +
                "Return only compact JSON that matches the schema. The melody is scale degrees 0-7. " +
                `Client image stats: ${JSON.stringify(stats)}`,
            },
            { type: "input_image", image_url: image, detail: "low" },
          ],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "photo_song_composition",
          schema: compositionSchema,
          strict: true,
        },
      },
    }),
  });

  if (!apiResponse.ok) {
    const detail = await apiResponse.text();
    throw new Error(`OpenAI composition failed: ${detail}`);
  }

  const result = await apiResponse.json();
  const outputText = result.output_text || result.output?.flatMap((item) => item.content || [])
    .find((item) => item.type === "output_text")?.text;

  return { aiEnabled: true, song: JSON.parse(outputText) };
}

async function createAiVocal(body) {
  if (!openAiKey) {
    return { aiEnabled: false };
  }

  const text = String(body.text || "").slice(0, 700);
  if (!text) return { aiEnabled: false };

  const apiResponse = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openAiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: ttsModel,
      voice: "shimmer",
      input: text,
      response_format: "mp3",
      instructions: "Perform this as a gentle AI-generated vocal hook for a short photo-inspired song.",
    }),
  });

  if (!apiResponse.ok) {
    return { aiEnabled: false };
  }

  const arrayBuffer = await apiResponse.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");
  return { aiEnabled: true, audio: `data:audio/mpeg;base64,${base64}` };
}

async function createSunoSong(body) {
  if (!apiframeKey) {
    return { enabled: false, error: "APIFRAME_API_KEY is not set." };
  }

  const title = cleanText(body.title || "PhotoSong", 80);
  const lyrics = cleanText(body.lyrics || "", 4900);
  const mood = cleanText(body.mood || "bright pop", 200);
  const vibe = cleanText(body.vibe || "photo inspired", 200);
  const tempo = Number(body.tempo || 110);
  const key = cleanText(body.key || "C Major", 80);

  if (!lyrics) {
    throw new Error("Lyrics are required for sung generation.");
  }

  const apiResponse = await fetch("https://api.apiframe.ai/v2/music/generate", {
    method: "POST",
    headers: {
      "X-API-Key": apiframeKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      prompt: lyrics,
      model: "suno",
      sunoParams: {
        custom_mode: true,
        instrumental: false,
        model_version: process.env.SUNO_MODEL_VERSION || "V5_5",
        title,
        style: `${mood}, ${vibe}, ${tempo} BPM, ${key}, 1 to 3 minute polished full song, verse chorus verse bridge final chorus, expressive vocals`,
        negative_tags: "distorted vocals, harsh noise, parody, artist imitation",
        style_weight: 0.7,
        weirdness_constraint: 0.35,
      },
    }),
  });

  const data = await apiResponse.json().catch(() => ({}));
  if (!apiResponse.ok) {
    throw new Error(data.error || data.message || `Apiframe request failed with ${apiResponse.status}`);
  }

  return {
    enabled: true,
    ...data,
    jobId: extractJobId(data),
  };
}

async function getSunoJob(jobId) {
  if (!apiframeKey) {
    return { enabled: false, error: "APIFRAME_API_KEY is not set." };
  }

  if (!/^[a-zA-Z0-9-]+$/.test(String(jobId || ""))) {
    throw new Error("Invalid Suno job id.");
  }

  const apiResponse = await fetch(`https://api.apiframe.ai/v2/jobs/${jobId}`, {
    headers: { "X-API-Key": apiframeKey },
  });
  const data = await apiResponse.json().catch(() => ({}));
  if (!apiResponse.ok) {
    throw new Error(data.error || data.message || `Apiframe job request failed with ${apiResponse.status}`);
  }

  const audioUrls = extractAudioUrls(data);
  return {
    enabled: true,
    ...data,
    status: normalizeStatus(data.status || data.state || data.jobStatus || data.output?.status),
    audioUrl: audioUrls[0] || null,
    audioUrls,
    debugShape: describeShape(data),
  };
}

function extractJobId(data) {
  return data.jobId || data.id || data.taskId || data.task_id || data.job_id ||
    data.data?.jobId || data.data?.id || data.data?.taskId || data.data?.task_id || data.data?.job_id || null;
}

function normalizeStatus(status) {
  const value = String(status || "PROCESSING").toUpperCase();
  if (["SUCCESS", "SUCCEEDED", "COMPLETE", "COMPLETED", "DONE", "FINISHED"].includes(value)) return "COMPLETED";
  if (["FAIL", "FAILED", "ERROR", "CANCELED", "CANCELLED"].includes(value)) return "FAILED";
  return value;
}

function extractAudioUrls(value, urls = []) {
  if (!value) return urls;
  if (typeof value === "string") {
    if (isLikelyAudioUrl(value)) urls.push(value);
    return urls;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => extractAudioUrls(item, urls));
    return urls;
  }
  if (typeof value === "object") {
    Object.entries(value).forEach(([key, child]) => {
      const keyHint = /audio|song|stream|download|source|url/i.test(key);
      if (typeof child === "string" && keyHint && /^https?:\/\//i.test(child)) {
        urls.push(child);
      } else {
        extractAudioUrls(child, urls);
      }
    });
  }
  return [...new Set(urls)];
}

function isLikelyAudioUrl(value) {
  return /^https?:\/\//i.test(value) && (
    /\.(mp3|wav|m4a|aac|ogg)(\?|#|$)/i.test(value) ||
    /audio|music|song|suno|cdn|download|stream/i.test(value)
  );
}

function describeShape(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 2) return typeof value;
  if (Array.isArray(value)) return value.slice(0, 2).map((item) => describeShape(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).slice(0, 20).map(([key, child]) => [key, describeShape(child, depth + 1)]),
  );
}

function cleanText(value, maxLength) {
  return String(value)
    .replace(/\r/g, "")
    .replace(/[^\S\n]+/g, " ")
    .trim()
    .slice(0, maxLength);
}

async function serveStatic(pathname, response) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = normalize(join(root, cleanPath));
  if (!filePath.startsWith(root)) {
    return sendJson(response, 403, { error: "Forbidden" });
  }

  try {
    const file = await readFile(filePath);
    response.writeHead(200, { "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream" });
    response.end(file);
  } catch {
    sendJson(response, 404, { error: "Not found" });
  }
}

function sendJson(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}

function setCorsHeaders(response) {
  response.setHeader("Access-Control-Allow-Origin", process.env.CORS_ORIGIN || "*");
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

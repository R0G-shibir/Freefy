const API_URL = process.env.EXPO_PUBLIC_AI_METADATA_API_URL?.trim();
const API_KEY = process.env.EXPO_PUBLIC_AI_METADATA_API_KEY?.trim();
const MODEL = process.env.EXPO_PUBLIC_AI_METADATA_MODEL?.trim();

export const AI_METADATA_BATCH_SIZE = 5;
const REQUEST_TIMEOUT_MS = 30000;

function cleanMetadataValue(value) {
  return String(value || '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\[[^\]]*(?:youtube|vidmate|1080p|720p|4k|official|lyrics|audio|video)[^\]]*\]/gi, ' ')
    .replace(/\([^)]*(?:youtube|vidmate|1080p|720p|4k|official|lyrics|audio|video)[^)]*\)/gi, ' ')
    .replace(/\b(?:downloaded?\s+(?:from|by)\s+)?(?:vidmate|youtube)\b/gi, ' ')
    .replace(/\s*(?:[-–—|]\s*)?(?:official\s+)?(?:music\s+)?(?:video|lyrics|audio)\s*$/i, '')
    .replace(/\b(?:1080p|720p|480p|4k|320kbps|128kbps)\b/gi, ' ')
    .replace(/[_|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s-–—]+|[\s-–—]+$/g, '')
    .trim();
}

export function isAiMetadataConfigured() {
  return Boolean(API_URL && MODEL);
}

export function getAiMetadataConfigStatus() {
  let apiHost = null;
  let looksLikeChatCompletionsEndpoint = false;
  if (API_URL) {
    try {
      const endpoint = new URL(API_URL);
      apiHost = endpoint.host;
      looksLikeChatCompletionsEndpoint = /\/chat\/completions\/?$/.test(endpoint.pathname);
    } catch {
      apiHost = 'invalid URL';
    }
  }
  return {
    configured: isAiMetadataConfigured(),
    hasApiUrl: Boolean(API_URL),
    hasModel: Boolean(MODEL),
    hasApiKey: Boolean(API_KEY),
    apiHost,
    looksLikeChatCompletionsEndpoint,
  };
}

function safeErrorDetail(value) {
  const detail = String(value || '').trim();
  if (!detail) return '';
  return detail
    .replace(API_KEY || '\u0000', '[redacted]')
    .replace(/Bearer\s+[^\s"',}]+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/[^\s"',}]+/gi, '[redacted URL]')
    .slice(0, 240);
}

export async function fetchAiMetadataBatch(tracks) {
  if (!API_URL || !MODEL) {
    throw new Error(
      'AI metadata is not configured. Set EXPO_PUBLIC_AI_METADATA_API_URL and EXPO_PUBLIC_AI_METADATA_MODEL.'
    );
  }
  if (!Array.isArray(tracks) || tracks.length === 0 || tracks.length > AI_METADATA_BATCH_SIZE) {
    throw new Error(`AI metadata batches must contain between 1 and ${AI_METADATA_BATCH_SIZE} tracks.`);
  }

  const expectedIds = new Set(tracks.map((track) => String(track.id)));
  const input = tracks.map((track) => ({
    id: String(track.id),
    filename: track.filename || track.title || '',
    titleHint: track.title || '',
  }));
  let endpoint;
  try {
    endpoint = new URL(API_URL);
  } catch {
    throw new Error('AI metadata API URL is invalid. Configure a full Chat Completions endpoint URL.');
  }
  if (endpoint.protocol !== 'https:') {
    throw new Error('AI metadata API URL must use HTTPS to protect requests and credentials.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  let responseBody;
  try {
    response = await fetch(API_URL, {
    method: 'POST',
    signal: controller.signal,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}),
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'track_metadata',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              tracks: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string' },
                    artist: { type: 'string' },
                    album: { type: 'string' },
                  },
                  required: ['id', 'title', 'artist', 'album'],
                },
              },
            },
            required: ['tracks'],
          },
        },
      },
      messages: [
        {
          role: 'system',
          content: 'Identify music metadata from local audio filenames. Return only valid JSON with exactly one top-level property, "tracks", an array containing one object for every input id. Each object must have exactly "id", "title", "artist", and "album" string properties. Clean VidMate/YouTube download labels, quality tags, file extensions, and promotional suffixes from the metadata. Do not invent an album; use an empty string when unknown.',
        },
        {
          role: 'user',
          content: JSON.stringify({ tracks: input }),
        },
      ],
    }),
    });
    responseBody = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error(`AI metadata request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds.`);
    }
    throw new Error(`AI metadata request failed: ${safeErrorDetail(error?.message) || 'Network error.'}`);
  } finally {
    clearTimeout(timeout);
  }

  console.info('AI metadata API response received.', {
    status: response.status,
    ok: response.ok,
    batchSize: tracks.length,
    apiHost: endpoint.host,
  });
  if (!response.ok) {
    let detail = '';
    try {
      const errorPayload = JSON.parse(responseBody);
      detail = errorPayload?.error?.message || errorPayload?.message || '';
    } catch {
      detail = responseBody;
    }
    const safeDetail = safeErrorDetail(detail);
    throw new Error(
      `AI metadata API returned HTTP ${response.status}${response.status === 429 ? ' (rate limited)' : ''}${safeDetail ? `: ${safeDetail}` : '.'}`
    );
  }
  let completion;
  try {
    completion = JSON.parse(responseBody);
  } catch {
    throw new Error(`AI metadata API returned invalid response JSON (HTTP ${response.status}).`);
  }
  const content = completion?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    const finishReason = completion?.choices?.[0]?.finish_reason;
    throw new Error(
      `AI metadata API returned no Chat Completions message content${finishReason ? ` (finish_reason: ${finishReason})` : ''}. Check endpoint and model compatibility.`
    );
  }

  let payload;
  try {
    payload = JSON.parse(content);
  } catch {
    throw new Error('AI metadata API returned invalid JSON.');
  }
  if (!Array.isArray(payload?.tracks)) {
    throw new Error('AI metadata response must contain a tracks array.');
  }

  const results = new Map();
  for (const item of payload.tracks) {
    const id = String(item?.id ?? '');
    if (!expectedIds.has(id) || results.has(id)) continue;
    const title = cleanMetadataValue(item.title);
    const artist = cleanMetadataValue(item.artist);
    if (!title || !artist || typeof item.album !== 'string') continue;
    results.set(id, {
      title,
      artist,
      albumName: cleanMetadataValue(item.album),
    });
  }
  if (!results.size || results.size < tracks.length) {
    console.warn('AI metadata response contained missing or invalid requested track records.', {
      requestedCount: tracks.length,
      validCount: results.size,
      returnedCount: payload.tracks.length,
      apiHost: endpoint.host,
    });
  }
  return results;
}

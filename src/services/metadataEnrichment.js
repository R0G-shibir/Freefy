const API_URL = process.env.EXPO_PUBLIC_AI_METADATA_API_URL?.trim();
const API_KEY = process.env.EXPO_PUBLIC_AI_METADATA_API_KEY?.trim();
const MODEL = process.env.EXPO_PUBLIC_AI_METADATA_MODEL?.trim();

export const AI_METADATA_BATCH_SIZE = 5;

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
  const response = await fetch(API_URL, {
    method: 'POST',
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

  if (!response.ok) {
    throw new Error(`AI metadata API returned HTTP ${response.status}.`);
  }
  const completion = await response.json();
  const content = completion?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new Error('AI metadata API returned no JSON message content.');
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
  return results;
}

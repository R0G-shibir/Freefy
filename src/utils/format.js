export function cleanPhoneTrackName(filename) {
  return String(filename || 'Phone track')
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Phone track';
}

export function formatTrackQuery(track) {
  return [track?.title, track?.artist].filter(Boolean).join(' ').trim();
}

export function timestampValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : 0;
  }
  return 0;
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
}

export function parseLRC(lrcText) {
  if (!lrcText) return [];
  const parsed = [];
  const timestampRegex = /\[(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\]/g;

  for (const [sourceIndex, line] of lrcText.split(/\r?\n/).entries()) {
    const timestamps = [];
    let timestampMatch;
    while ((timestampMatch = timestampRegex.exec(line)) !== null) {
      const minutes = parseInt(timestampMatch[1], 10);
      const seconds = parseInt(timestampMatch[2], 10);
      const fraction = timestampMatch[3] || '';
      const milliseconds = fraction
        ? fraction.length === 1
          ? parseInt(fraction, 10) * 100
          : fraction.length === 2
            ? parseInt(fraction, 10) * 10
            : parseInt(fraction, 10)
        : 0;
      timestamps.push(minutes * 60 + seconds + milliseconds / 1000);
    }

    if (timestamps.length === 0) continue;
    const text = line.replace(timestampRegex, '').trim();
    if (!text) continue;
    timestamps.forEach((time) => parsed.push({ time, text, sourceIndex }));
  }

  return parsed.sort((a, b) => a.time - b.time);
}

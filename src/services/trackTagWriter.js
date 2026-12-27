export async function writeTrackTags(track, metadata) {
  if (!track?.uri || !metadata) {
    console.warn('Embedded audio tags were not written: the track URI or metadata is unavailable.');
    return false;
  }

  console.warn(
    `Embedded audio tags were not written for "${track.title || track.id}": Expo MediaLibrary does not provide writable access to this audio asset. Android Scoped Storage or read-only file access may prevent tag updates. In-app metadata was saved instead.`
  );
  return false;
}

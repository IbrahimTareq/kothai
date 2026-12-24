// Saves photos one at a time and drops the picker's copy of each once it has been
// handed over, not all of them on Disconnect: a photo still waiting its turn
// exists nowhere else in the app, and closing the sheet does not stop the loop.
export async function savePhotos<P, O>(
  photos: P[],
  save: (photo: P, i: number) => Promise<O>,
  drop: (photo: P) => void,
): Promise<O[]> {
  const outcomes: O[] = []
  for (const [i, photo] of photos.entries()) {
    outcomes.push(await save(photo, i))
    drop(photo)
  }
  return outcomes
}

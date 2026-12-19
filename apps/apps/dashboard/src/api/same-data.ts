// A poll that reads what is already on screen must change nothing: the old value is kept (the same object), so no
// screen below it draws again and nothing flickers or loses its place. Replies are plain JSON, so comparing their
// text is exact.
export function keepIfSame<T>(now: T, next: T): T {
  return JSON.stringify(now) === JSON.stringify(next) ? now : next
}

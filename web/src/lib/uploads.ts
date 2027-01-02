// Upload limits, shared by the forms and the server actions.
// The forms check the size before sending: a request over the body limit in next.config.ts is
// refused before the action runs, so the action alone could never show its own message.
export const MAX_RESUME_BYTES = 4 * 1024 * 1024;
export const RESUME_TOO_BIG = "The resume must be 4 MB or smaller.";

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const PHOTO_TOO_BIG = "Photo must be 2 MB or smaller.";

export function isFileOver(form: HTMLFormElement, field: string, maxBytes: number) {
  const file = new FormData(form).get(field);
  return file instanceof File && file.size > maxBytes;
}

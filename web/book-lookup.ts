export type LookupResult = {
  title: string;
  author: string | null;
  isbn: string;
  publisher: string | null;
  published_at: string | null;
  description: string | null;
  image_url: string | null;
};

export type ImportField = "title" | "author" | "publisher" | "published_at" | "description" | "image_url" | "isbn";

export type BookFields = {
  title: string;
  author: string;
  publisher: string;
  publishedAt: string;
  isbn: string;
  imageUrl: string;
  description: string;
};

export function applyLookupSelection(current: BookFields, result: LookupResult, selected: Record<ImportField, boolean>): BookFields {
  return {
    ...current,
    ...(selected.title && result.title ? { title: result.title } : {}),
    ...(selected.isbn && result.isbn ? { isbn: result.isbn } : {}),
    ...(selected.author && result.author ? { author: result.author } : {}),
    ...(selected.publisher && result.publisher ? { publisher: result.publisher } : {}),
    ...(selected.published_at && result.published_at ? { publishedAt: result.published_at } : {}),
    ...(selected.description && result.description ? { description: result.description } : {}),
    ...(selected.image_url && result.image_url ? { imageUrl: result.image_url } : {}),
  };
}

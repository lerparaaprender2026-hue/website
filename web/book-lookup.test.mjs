import assert from "node:assert/strict";
import test from "node:test";
import { applyLookupSelection } from "./book-lookup.ts";

const previous = {
  title: "Livro anterior",
  author: "Autora anterior",
  publisher: "Editora anterior",
  publishedAt: "2000-01-01",
  isbn: "9781234567897",
  imageUrl: "https://example.com/capa-anterior.jpg",
  description: "Descrição anterior",
};

const found = {
  title: "Fantastic Mr. Fox",
  author: "Roald Dahl",
  publisher: "Puffin",
  published_at: "1988-01-01",
  isbn: "9780140328721",
  image_url: "https://books.google.com/books/content?id=DlQbmJc5WlQC&img=1&zoom=1",
  description: "Descrição encontrada",
};

const allSelected = {
  title: true, author: true, publisher: true, published_at: true, description: true, image_url: true, isbn: true,
};

test("a busca não altera os campos até a confirmação de importação", () => {
  const pending = found;
  assert.equal(previous.publisher, "Editora anterior");
  assert.equal(previous.imageUrl, "https://example.com/capa-anterior.jpg");
  assert.equal(pending.publisher, "Puffin");
});

test("a confirmação importa somente campos escolhidos e substitui editora/capa", () => {
  const selected = { ...allSelected, title: false, author: false, description: false };
  const updated = applyLookupSelection(previous, found, selected);
  assert.equal(updated.title, previous.title);
  assert.equal(updated.author, previous.author);
  assert.equal(updated.publisher, "Puffin");
  assert.equal(updated.imageUrl, found.image_url);
  assert.equal(updated.isbn, found.isbn);
  assert.equal(previous.publisher, "Editora anterior");
});

test("livro sem capa ou editora mantém os dados atuais após autorizar", () => {
  const updated = applyLookupSelection(previous, {
    ...found, title: "The Sleeper Awakes", publisher: null, image_url: null,
  }, allSelected);
  assert.equal(updated.title, "The Sleeper Awakes");
  assert.equal(updated.publisher, previous.publisher);
  assert.equal(updated.imageUrl, previous.imageUrl);
});

test("sem seleção não há substituição", () => {
  const selected = Object.fromEntries(Object.keys(allSelected).map((key) => [key, false]));
  assert.deepEqual(applyLookupSelection(previous, found, selected), previous);
});

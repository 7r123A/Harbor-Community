import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub";
import { mergeEBookMetadata, type EBook } from "../src/lib/ebook/api";
import { bookEntry, bookFileUri, bookFileName } from "../src/lib/ebook/book-folder";
import { addEBookFolder, listEBookSources, removeEBookSource } from "../src/lib/ebook/sources";

test("Android book entries retain provider IDs and use display names for opaque documents", () => {
  const uri = "content://books/tree/44/document/65%23a";
  const name = "Mötley #1 (vol. 2).PDF";
  const file = bookEntry({ uri, name, isDirectory: false });
  assert.equal(file.isFile, true);
  assert.match(file.path, /\.pdf$/i);
  assert.equal(bookFileName(file.path), name);
  assert.equal(bookFileUri(file.path), uri);
  const folder = bookEntry({ uri, name: "Volumes", isDirectory: true });
  assert.equal(folder.path, uri);
  assert.equal(folder.isFile, false);
  const desktop = "C:\\Books\\vol #1.epub";
  assert.equal(bookFileUri(desktop), desktop);
  assert.equal(bookFileName(desktop), "vol #1.epub");
});

test("local paths and Android document IDs never replace the book title", () => {
  const file = bookEntry({
    name: "Wind & Water.epub",
    uri: "content://books/tree/44/document/44%2FWind%20%26%20Water.epub",
    isDirectory: false,
  });
  const book: EBook = {
    id: "source:local:1",
    source: "source",
    providerId: "local:abc",
    title: "Wind & Water",
    authors: [],
    description: "",
    genres: [],
  };
  for (const sourceItemId of [
    file.path,
    "content://books/tree/44/document/archive",
    "C:\\Books\\Wind.epub",
  ]) {
    const [result] = mergeEBookMetadata([{ ...book, sourceItemId }], []);
    assert.equal(result.title, book.title);
    assert.equal(result.sourceItemId, sourceItemId);
  }
  const remote = { ...book, providerId: "catalog", sourceItemId: "/books/river-stories" };
  assert.equal(mergeEBookMetadata([remote], [])[0].title, "river stories");
});

test("picking the same Android folder twice keeps one named local source", () => {
  const tree = "content://books/tree/321";
  assert.ok(addEBookFolder(tree, "My books"));
  assert.ok(addEBookFolder(tree, "My books"));
  const entries = listEBookSources().filter((source) => source.location === tree);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, "My books");
  removeEBookSource(entries[0].id);
  assert.ok(!listEBookSources().some((source) => source.location === tree));
});

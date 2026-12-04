import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Book } from "../book/book.js";

describe("book", () => {
  it("holds one position and only a close frees it", () => {
    const book = new Book();
    book.open({
      market: "SIM",
      side: "long",
      qty: 1,
      price: 100,
      hypothetical: false,
      openedAt: 0,
      orderId: "1",
    });
    assert.equal(book.isOpen(), true);
    assert.throws(() =>
      book.open({
        market: "OTHER",
        side: "long",
        qty: 1,
        price: 5,
        hypothetical: false,
        openedAt: 1,
        orderId: "2",
      }),
    );
    book.close();
    assert.equal(book.isOpen(), false);
    book.open({
      market: "OTHER",
      side: "long",
      qty: 1,
      price: 5,
      hypothetical: true,
      openedAt: 2,
      orderId: null,
    });
    assert.equal(book.current()?.market, "OTHER");
  });
});

export type BookSide = "long" | "short" | "working";

export interface OpenPosition {
  market: string;
  side: BookSide;
  qty: number;
  price: number;
  /** True when shadow mode recorded a position the broker never saw. */
  hypothetical: boolean;
  openedAt: number;
  orderId: string | null;
}

/**
 * One open position. While it is open the desk must not scan.
 * Only closing the position frees the book.
 */
export class Book {
  private position: OpenPosition | null = null;

  isOpen(): boolean {
    return this.position != null;
  }

  current(): OpenPosition | null {
    return this.position;
  }

  open(position: OpenPosition): void {
    if (this.position) {
      throw new Error(`Book is locked by ${this.position.market}. Close it before opening another.`);
    }
    this.position = position;
  }

  close(): OpenPosition {
    if (!this.position) throw new Error("Book is already flat.");
    const position = this.position;
    this.position = null;
    return position;
  }
}

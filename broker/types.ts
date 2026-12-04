export interface OrderRequest {
  market: string;
  side: "buy" | "sell";
  qty: number;
  type: "market" | "limit";
  limitPrice?: number;
  reason: string;
}

export interface Fill {
  status: "filled";
  market: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  fee: number;
  gas: number;
  orderId: string;
  ts: number;
  reason: string;
}

export interface WorkingOrder {
  status: "working";
  market: string;
  side: "buy" | "sell";
  qty: number;
  limitPrice: number;
  orderId: string;
  ts: number;
  reason: string;
}

export interface OrderReject {
  status: "rejected";
  market: string;
  reason: string;
  orderId: string;
  ts: number;
}

export type SubmitResult = Fill | WorkingOrder | OrderReject;

export interface BrokerPosition {
  market: string;
  qty: number;
  avgPrice: number;
}

/**
 * The only broker surface the desk knows. A live implementation is refused.
 * Methods are async so a paper fill and a hypothetical live round-trip share a signature.
 */
export interface Broker {
  submit(order: OrderRequest): Promise<SubmitResult>;
  cancelAll(market?: string): Promise<string[]>;
  flatten(market: string, reason: string): Promise<SubmitResult>;
  mark(market: string, bid: number, ask: number, ts: number): void;
  position(market: string): BrokerPosition | null;
  equity(): number;
  cash(): number;
  grossNotional(): number;
}

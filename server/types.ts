export type Seat = 0 | 1;
export type Phase = 'waiting' | 'ready' | 'countdown' | 'result';
export interface Joke { setup: string; punchline: string }
export interface RoundResult {
  winner: Seat | null;
  reason: 'win' | 'tie' | 'invalid';
  reactions: [number | null, number | null];
  joke: Joke | null;
}
export interface RoomSnapshot {
  code: string;
  roundId: string;
  phase: Phase;
  players: [{ seat: 0; present: boolean; ready: boolean }, { seat: 1; present: boolean; ready: boolean }];
  pullAt: number | null;
  snapAt: number | null;
  result: RoundResult | null;
  serverTime: number;
}
export interface Session { code: string; token: string; seat: Seat; room: RoomSnapshot }
export interface SyncInput {
  token: string;
  roundId: string;
  action?: 'ready' | 'pull' | 'replay' | 'cancel';
  eventId?: string;
  reactionMs?: number;
}

export const methods = ['classic', 'lexical', 'outline', 'hybrid'] as const;
export type Method = typeof methods[number];
export const DEFAULT_METHOD: Method = 'classic';
export type Document = { id: string; title: string; text: string };
export type Hit = { id: string; path: string[]; excerpt: string; start: number; end: number; score: number };
export type Case = { question: string; expected: string[]; evidence?: string };
export type Suite = { name: string; documents: Document[]; cases: Case[] };

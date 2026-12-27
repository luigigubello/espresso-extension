// Compares how a login looks with the references of the protected services. Pure.
//
// No single comparison is enough. Many honest logins have the same form as a
// protected one, so the whole area must agree in both its parts, or the logo too.
// The shape without colours recognises a dark copy of a light page.

import { decode, shapeOf, similarity, weakestPart } from './fingerprint.ts';
import { decodeLogo, logoSimilarity } from './logo.ts';
import { builtinReferences } from './references.ts';
import type { ProtectedService } from './types.ts';

/** One login field on screen. */
export interface Look {
  /** Fingerprint of the area around the field. */
  print: Int8Array;
  /** Every mark above the field: one may be the logo. */
  marks: readonly Int8Array[];
}

export interface VisualMatch {
  serviceId: string;
  serviceName: string;
  /** Of the area around the field. */
  similarity: number;
  /** 'form': only the form is alike. 'recoloured': all is in the same place, with other colours. */
  look: 'same' | 'recoloured' | 'form' | null;
  logo: boolean;
}

/** With another logo above it, a form says nothing: it is only told in the advanced view. */
export const LOOK_WEIGHT = { same: 70, recoloured: 45, form: 0 };
export const LOGO_WEIGHT = 40;

// The genuine logins of 42 other sites reach 0.92 in shape, 0.83 in its weakest
// part and 0.89 in logo. Those over the threshold reach 0.58 in their weakest part.
const SAME_PART = 0.7;
const SAME_SHAPE = 0.93;
const SAME_SHAPE_PART = 0.85;
const SAME_LOGO = 0.92;

interface References {
  prints: Int8Array[];
  logos: Int8Array[];
}

function referencesOf(service: ProtectedService): References {
  const all: Array<{ print: string; logo?: string }> = [...builtinReferences(service), ...service.references];
  return {
    prints: all.map((r) => decode(r.print)).filter((p) => p !== null),
    logos: all.map((r) => decodeLogo(r.logo)).filter((l) => l !== null),
  };
}

const closest = (values: number[]) => values.reduce((a, b) => Math.max(a, b), 0);

/** Similarity of the area around the field with the closest reference, built-in ones included. */
export function serviceSimilarity(print: Int8Array, service: ProtectedService): number {
  return closest(referencesOf(service).prints.map((r) => similarity(print, r)));
}

export function logoSimilarityOf(marks: readonly Int8Array[], service: ProtectedService): number {
  return closest(referencesOf(service).logos.flatMap((r) => marks.map((m) => logoSimilarity(m, r))));
}

function compare({ print, marks }: Look, service: ProtectedService, threshold: number): VisualMatch {
  const { prints, logos } = referencesOf(service);
  const logo = logos.some((r) => marks.some((m) => logoSimilarity(m, r) >= SAME_LOGO));
  const shape = shapeOf(print);
  let best = 0;
  let same = false;
  let recoloured = false;
  for (const reference of prints) {
    const value = similarity(print, reference);
    best = Math.max(best, value);
    same ||= value >= threshold && (logo || weakestPart(print, reference) >= SAME_PART);
    const other = shapeOf(reference);
    recoloured ||= similarity(shape, other) >= SAME_SHAPE && weakestPart(shape, other) >= SAME_SHAPE_PART;
  }
  const look = same ? 'same' : recoloured ? 'recoloured' : best >= threshold ? 'form' : null;
  return { serviceId: service.id, serviceName: service.name, similarity: best, look, logo };
}

export function weightOf(match: VisualMatch): number {
  return (match.look ? LOOK_WEIGHT[match.look] : 0) + (match.logo ? LOGO_WEIGHT : 0);
}

/** The service that these logins imitate most, if any. */
export function bestVisualMatch(looks: readonly Look[], services: readonly ProtectedService[], threshold: number): VisualMatch | null {
  const all = looks.flatMap((look) => services.map((s) => compare(look, s, threshold))).filter((m) => m.look || m.logo);
  return all.sort((a, b) => weightOf(b) - weightOf(a) || b.similarity - a.similarity)[0] ?? null;
}

/** For the calibration: the most similar service, even if far from a match. */
export function closestService(print: Int8Array, services: readonly ProtectedService[]): { service: string; similarity: number } | null {
  const all = services.map((s) => ({ service: s.name, similarity: serviceSimilarity(print, s) }));
  return all.filter((s) => s.similarity > 0).sort((a, b) => b.similarity - a.similarity)[0] ?? null;
}

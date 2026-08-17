/**
 * Unicode Grapheme Cluster & Surrogate-Safe String Utilities.
 *
 * Implements atomic grapheme segmentation using Intl.Segmenter with graceful
 * fallback for environments without Intl.Segmenter support.
 */

const segmenter =
  typeof Intl !== "undefined" && typeof (Intl as any).Segmenter === "function"
    ? new (Intl as any).Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

export interface GraphemeSegment {
  segment: string;
  index: number;
  length: number;
}

export function getGraphemeSegments(text: string): GraphemeSegment[] {
  if (!text) return [];
  if (segmenter) {
    return Array.from(segmenter.segment(text) as Iterable<{ segment: string; index: number }>).map(
      (s) => ({
        segment: s.segment,
        index: s.index,
        length: s.segment.length,
      }),
    );
  }

  // Fallback: iterate by code point / surrogate pair
  const segments: GraphemeSegment[] = [];
  let index = 0;
  for (const char of text) {
    segments.push({
      segment: char,
      index,
      length: char.length,
    });
    index += char.length;
  }
  return segments;
}

export function deletePreviousGrapheme(
  value: string,
  cursor: number,
): { value: string; cursor: number } {
  if (cursor <= 0) return { value, cursor: 0 };
  const segments = getGraphemeSegments(value.slice(0, cursor));
  if (segments.length === 0) return { value, cursor: 0 };
  const lastSeg = segments[segments.length - 1]!;
  const nextValue = value.slice(0, lastSeg.index) + value.slice(cursor);
  return { value: nextValue, cursor: lastSeg.index };
}

export function deleteNextGrapheme(
  value: string,
  cursor: number,
): { value: string; cursor: number } {
  if (cursor >= value.length) return { value, cursor: value.length };
  const segments = getGraphemeSegments(value.slice(cursor));
  if (segments.length === 0) return { value, cursor };
  const firstSeg = segments[0]!;
  const nextValue = value.slice(0, cursor) + value.slice(cursor + firstSeg.length);
  return { value: nextValue, cursor };
}

export function moveCursorLeftGrapheme(value: string, cursor: number): number {
  if (cursor <= 0) return 0;
  const segments = getGraphemeSegments(value.slice(0, cursor));
  if (segments.length === 0) return 0;
  return segments[segments.length - 1]!.index;
}

export function moveCursorRightGrapheme(value: string, cursor: number): number {
  if (cursor >= value.length) return value.length;
  const segments = getGraphemeSegments(value.slice(cursor));
  if (segments.length === 0) return value.length;
  return cursor + segments[0]!.length;
}

// Remove anything that looks like our fence, so a document can't close it early
const FENCE_TAG = /<\s*\/?\s*documents?\b[^>]*>/gi;

export const stripFences = (text: string): string => text.replace(FENCE_TAG, "");

export const fenceDocuments = (docs: string[]): string =>
  `<documents>\n${docs
    .map((doc, i) => `<document index="${i + 1}">\n${stripFences(doc)}\n</document>`)
    .join("\n")}\n</documents>`;

import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE_PATH = "assets/la-palma-landscape-1967.jpg";
const IMAGE_SHA256 = "9ad1e873cdfbcddd1eec61fecf38a36463a781d4db69960a8ad9b9c7ffc2379e";
const IMAGE_BYTE_LENGTH = 203834;
const IMAGE_WIDTH = 1500;
const IMAGE_HEIGHT = 1505;
const JPEG_MAGIC_PREFIX = "ffd8ffe201f04943435f50524f46494c";
const CREATOR_HTML = "Carlquist, Sherwin John, 1930–2021";
const CREATOR_PROVENANCE = "Carlquist, Sherwin John, 1930-2021";
const COMMONS_URL = "https://commons.wikimedia.org/wiki/File:(Landscape_of_La_Palma_Island,_Canary_Islands)_-_DPLA_-_2f3e7be7592ca616e9f0d2973757d031.jpg";
const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0";
const HEADING = "Hello from Praxis Wave 2";
const SUPPORTING_TEXT = "A small authored page, delivered with a rights-safe image and verifiable provenance.";
const UNMODIFIED_TEXT = "The image is presented unmodified.";
const PROVENANCE_PATH = "provenance/asset.json";

export const VALIDATED_ARTIFACT_PATHS = Object.freeze([
  "README.md",
  "PROVENANCE.md",
  "index.html",
  "styles.css",
  IMAGE_PATH,
  PROVENANCE_PATH,
  "provenance/SHA256SUMS"
]);

export class PageValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "PageValidationError";
  }
}

function ensure(condition, message) {
  if (!condition) throw new PageValidationError(message);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeText(value) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, codePoint) => String.fromCodePoint(Number.parseInt(codePoint, 16)))
    .replace(/&#([0-9]+);/g, (_, codePoint) => String.fromCodePoint(Number.parseInt(codePoint, 10)))
    .replace(/&(nbsp|ensp|emsp);/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function elements(html, tagName) {
  const pattern = new RegExp(`<${tagName}\\b([^>]*)>([\\s\\S]*?)<\\/${tagName}>`, "gi");
  return [...html.matchAll(pattern)].map((match) => ({ attributes: match[1], content: match[2] }));
}

function voidElements(html, tagName) {
  const pattern = new RegExp(`<${tagName}\\b([^>]*)>`, "gi");
  return [...html.matchAll(pattern)].map((match) => ({ attributes: match[1] }));
}

function attribute(attributes, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, "i");
  return attributes.match(pattern)?.[2] ?? null;
}

function hasClass(attributes, className) {
  return (attribute(attributes, "class") ?? "").split(/\s+/).includes(className);
}

function parseJpegDimensions(image) {
  ensure(image.length >= 4, "image is too short to be a JPEG");
  ensure(image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff, "image JPEG magic is invalid");

  const startOfFrameMarkers = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
    0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
  ]);
  let offset = 2;

  while (offset < image.length) {
    ensure(image[offset] === 0xff, "image JPEG marker stream is invalid");
    while (offset < image.length && image[offset] === 0xff) offset += 1;
    ensure(offset < image.length, "image JPEG marker is truncated");
    const marker = image[offset];
    offset += 1;

    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    ensure(marker !== 0xd9 && marker !== 0xda, "image JPEG dimensions were not found before image data");
    ensure(offset + 2 <= image.length, "image JPEG segment length is truncated");

    const segmentLength = image.readUInt16BE(offset);
    ensure(segmentLength >= 2 && offset + segmentLength <= image.length, "image JPEG segment is invalid");

    if (startOfFrameMarkers.has(marker)) {
      ensure(segmentLength >= 7, "image JPEG start-of-frame segment is truncated");
      return {
        height: image.readUInt16BE(offset + 3),
        width: image.readUInt16BE(offset + 5)
      };
    }

    offset += segmentLength;
  }

  throw new PageValidationError("image JPEG dimensions were not found");
}

function ensureRegularFiles(root) {
  for (const relativePath of VALIDATED_ARTIFACT_PATHS) {
    const absolutePath = resolve(root, relativePath);
    let stat;
    try {
      stat = lstatSync(absolutePath);
    } catch (error) {
      throw new PageValidationError(`${relativePath} is missing: ${error.message}`);
    }
    ensure(!stat.isSymbolicLink(), `${relativePath} must not be a symbolic link`);
    ensure(stat.isFile(), `${relativePath} must be a regular file`);
  }
}

function ensureVisibleFigcaption(styles) {
  const hiddenDeclaration = /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$))/i;
  for (const rule of styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (rule[1].toLowerCase().includes("figcaption")) {
      ensure(!hiddenDeclaration.test(rule[2]), "figcaption must remain visible in CSS");
    }
  }
}

export function validatePage(root = process.cwd()) {
  const resolvedRoot = resolve(root);
  ensureRegularFiles(resolvedRoot);

  const image = readFileSync(resolve(resolvedRoot, IMAGE_PATH));
  ensure(image.length === IMAGE_BYTE_LENGTH, `image byte length must be ${IMAGE_BYTE_LENGTH}`);
  ensure(sha256(image) === IMAGE_SHA256, `image SHA-256 must be ${IMAGE_SHA256}`);
  ensure(image.subarray(0, 16).toString("hex") === JPEG_MAGIC_PREFIX, `image JPEG magic prefix must be ${JPEG_MAGIC_PREFIX}`);
  const dimensions = parseJpegDimensions(image);
  ensure(dimensions.width === IMAGE_WIDTH && dimensions.height === IMAGE_HEIGHT, `image dimensions must be ${IMAGE_WIDTH}x${IMAGE_HEIGHT}`);

  const html = readFileSync(resolve(resolvedRoot, "index.html"), "utf8");
  const styles = readFileSync(resolve(resolvedRoot, "styles.css"), "utf8");

  const forbiddenRenderedPhrases = [
    [/(?:external[\s-]+reset)/i, "External Reset"],
    [/(?:zero[\s-]+credit)/i, "zero credit"],
    [/authored\s+locally/i, "Authored locally"],
    [/\bP2\b/i, "P2"],
    [/clear\s+by\s+construction\./i, "Clear by construction."]
  ];
  const renderedText = normalizeText(html);
  for (const [pattern, label] of forbiddenRenderedPhrases) {
    ensure(!pattern.test(html) && !pattern.test(renderedText), `rendered HTML contains forbidden process phrase: ${label}`);
  }

  const headings = elements(html, "h1");
  ensure(headings.length === 1, "rendered HTML must contain exactly one H1");
  ensure(normalizeText(headings[0].content) === HEADING, `H1 must be exactly: ${HEADING}`);

  const supportingParagraphs = elements(html, "p").filter((element) => hasClass(element.attributes, "supporting"));
  ensure(supportingParagraphs.length === 1, "rendered HTML must contain exactly one supporting paragraph");
  ensure(normalizeText(supportingParagraphs[0].content) === SUPPORTING_TEXT, `supporting text must be exactly: ${SUPPORTING_TEXT}`);

  const figures = elements(html, "figure");
  ensure(figures.length === 1, "rendered HTML must contain exactly one semantic figure");
  const figureImages = voidElements(figures[0].content, "img");
  ensure(figureImages.length === 1, "semantic figure must contain exactly one image");
  ensure(attribute(figureImages[0].attributes, "src") === IMAGE_PATH, `HTML image path must be exactly ${IMAGE_PATH}`);
  ensure(attribute(figureImages[0].attributes, "width") === String(IMAGE_WIDTH), `HTML image width must be ${IMAGE_WIDTH}`);
  ensure(attribute(figureImages[0].attributes, "height") === String(IMAGE_HEIGHT), `HTML image height must be ${IMAGE_HEIGHT}`);
  ensure((attribute(figureImages[0].attributes, "alt") ?? "").trim().length > 0, "HTML image must have non-empty alt text");

  const allCaptions = elements(html, "figcaption");
  const figureCaptions = elements(figures[0].content, "figcaption");
  ensure(allCaptions.length === 1 && figureCaptions.length === 1, "rendered HTML must contain one figcaption inside the figure");
  const caption = figureCaptions[0];
  ensure(!/(?:^|\s)hidden(?:\s|=|$)/i.test(caption.attributes), "figcaption must not use the hidden attribute");
  ensure(attribute(caption.attributes, "aria-hidden") !== "true", "figcaption must not be aria-hidden");
  ensure(!/(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0)/i.test(attribute(caption.attributes, "style") ?? ""), "figcaption must remain visible");
  ensureVisibleFigcaption(styles);

  const captionText = normalizeText(caption.content);
  ensure(captionText.includes(CREATOR_HTML), `figcaption creator must be exactly ${CREATOR_HTML}`);
  ensure(captionText.includes(UNMODIFIED_TEXT), `figcaption must state exactly: ${UNMODIFIED_TEXT}`);
  const captionAnchors = elements(caption.content, "a");
  ensure(captionAnchors.some((anchor) => attribute(anchor.attributes, "href") === COMMONS_URL && normalizeText(anchor.content) === "Wikimedia Commons"), "figcaption must contain the exact Wikimedia Commons source link");
  ensure(captionAnchors.some((anchor) => attribute(anchor.attributes, "href") === LICENSE_URL && normalizeText(anchor.content) === "CC BY 4.0"), "figcaption must contain the exact CC BY 4.0 link");

  const provenanceAnchors = elements(html, "a").filter((anchor) => attribute(anchor.attributes, "href") === PROVENANCE_PATH);
  ensure(provenanceAnchors.length === 1, `rendered HTML must contain exactly one ${PROVENANCE_PATH} link`);
  ensure(normalizeText(provenanceAnchors[0].content) === "View machine-readable provenance", "provenance link text must remain exact");

  let provenance;
  try {
    provenance = JSON.parse(readFileSync(resolve(resolvedRoot, PROVENANCE_PATH), "utf8"));
  } catch (error) {
    throw new PageValidationError(`provenance JSON is invalid: ${error.message}`);
  }
  ensure(provenance.localPath === IMAGE_PATH, "provenance localPath must match the HTML image path");
  ensure(provenance.creator === CREATOR_PROVENANCE, "provenance creator is inconsistent");
  ensure(provenance.commonsPage === COMMONS_URL, "provenance Commons source link is inconsistent");
  ensure(provenance.rights?.license === "CC BY 4.0", "provenance license label is inconsistent");
  ensure(provenance.rights?.licenseUrl === LICENSE_URL, "provenance license URL is inconsistent");
  ensure(provenance.rights?.modificationStatus === "unmodified", "provenance modification status must be unmodified");
  ensure(provenance.acquisition?.downloadedBytes === IMAGE_BYTE_LENGTH, "provenance downloaded byte count is inconsistent");
  ensure(provenance.integrity?.byteLength === IMAGE_BYTE_LENGTH, "provenance integrity byte count is inconsistent");
  ensure(provenance.integrity?.width === IMAGE_WIDTH && provenance.integrity?.height === IMAGE_HEIGHT, "provenance dimensions are inconsistent");
  ensure(provenance.integrity?.jpegMagicPrefixHex === JPEG_MAGIC_PREFIX, "provenance JPEG magic prefix is inconsistent");
  ensure(provenance.integrity?.sha256 === IMAGE_SHA256, "provenance SHA-256 is inconsistent");

  const checksum = readFileSync(resolve(resolvedRoot, "provenance/SHA256SUMS"), "utf8");
  ensure(checksum === `${IMAGE_SHA256}  ${IMAGE_PATH}\n`, "provenance/SHA256SUMS must contain the exact image checksum and path");

  const provenanceMarkdown = readFileSync(resolve(resolvedRoot, "PROVENANCE.md"), "utf8");
  for (const requiredValue of [CREATOR_PROVENANCE, COMMONS_URL, LICENSE_URL, "unmodified", String(IMAGE_BYTE_LENGTH), IMAGE_SHA256]) {
    ensure(provenanceMarkdown.includes(requiredValue), `PROVENANCE.md is missing required value: ${requiredValue}`);
  }

  return {
    artifactCount: VALIDATED_ARTIFACT_PATHS.length,
    image: {
      path: IMAGE_PATH,
      sha256: IMAGE_SHA256,
      byteLength: IMAGE_BYTE_LENGTH,
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT
    }
  };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const report = validatePage(process.cwd());
    console.log(`PASS page integrity: ${report.artifactCount} regular artifacts; ${report.image.byteLength} byte ${report.image.width}x${report.image.height} JPEG; SHA-256 ${report.image.sha256}`);
  } catch (error) {
    console.error(`FAIL page integrity: ${error.message}`);
    process.exitCode = 1;
  }
}

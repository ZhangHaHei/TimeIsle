// Keep PDF.js and its offline worker out of the initial web/native bundle.
export { AnnotationMode, getDocument, PDFWorker } from "pdfjs-dist";
export { default as InlineWorker } from "pdfjs-dist/build/pdf.worker.min.mjs?worker&inline";

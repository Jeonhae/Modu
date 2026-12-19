# Spec Delta

## Purpose

Defines reliable PDF opening on the supported Windows WebView2 138.0.3351.95+ runtime baseline, binary data handling across native IPC, loading fallback behavior, and import-time metadata and cover extraction diagnostics.

## ADDED Requirements

### Requirement: PDF documents open on the supported Windows WebView runtime
The PDF reader SHALL open valid PDFs on Windows WebView2 138.0.3351.95 and newer without depending on JavaScript built-ins unavailable in that runtime baseline.

#### Scenario: Valid PDF opens on WebView2 138
- **GIVEN** a valid non-empty PDF is imported into the library and the app runs on WebView2 138.0.3351.95
- **WHEN** the user opens the book
- **THEN** the reader loads the document, reports its page count, and renders the first page without showing an empty-file error

### Requirement: Native binary payloads reach the PDF engine without byte loss
PDF file and byte-range data returned across the native IPC boundary SHALL be handled identically whether delivered as an ArrayBuffer, Uint8Array, or byte array, preserving the complete length and requested offsets.

#### Scenario: Whole-file payload preserves all bytes
- **GIVEN** a native PDF file read returns a non-empty ArrayBuffer
- **WHEN** the PDF engine prepares the document data
- **THEN** the data delivered to the PDF engine has the same byte length and identical bytes

#### Scenario: Range payload preserves requested bytes
- **GIVEN** native PDF range reads return ArrayBuffer chunks
- **WHEN** the reader requests a byte range for the document
- **THEN** the engine receives the exact non-empty bytes at the requested offset and can complete loading

### Requirement: Range read failure ends the attempt promptly
When a native PDF byte-range read fails or returns an empty payload for a non-empty request, the active range-loading attempt SHALL terminate promptly so the reader can move to the next fallback or report the failure instead of waiting indefinitely.

#### Scenario: Native range read rejects
- **GIVEN** the reader is loading a PDF through byte ranges
- **WHEN** a native range request fails
- **THEN** the range attempt fails promptly and the loading chain proceeds to its next stage or reports an error

#### Scenario: Empty range payload for a non-empty request
- **GIVEN** the reader requests a positive-length byte range
- **WHEN** the native range read returns zero bytes
- **THEN** the range attempt fails promptly rather than forwarding an empty chunk

### Requirement: Fallback chain preserves the real failure cause
The reader SHALL try its supported PDF loading strategies in order and SHALL NOT report a runtime or transport failure as a zero-byte PDF when the source file has non-zero size. It SHALL record each stage failure in diagnostics and classify failures from native file-size, missing/unreadable state, and stage context rather than error-message wording.

#### Scenario: Non-empty PDF fails in the engine
- **GIVEN** a PDF's confirmed on-disk size is non-zero
- **WHEN** every PDF loading strategy fails
- **THEN** the displayed error identifies a PDF engine/loading failure rather than claiming the file is zero bytes, and the diagnostic log records each stage's cause

#### Scenario: Truly empty PDF
- **GIVEN** a PDF's confirmed on-disk size is zero
- **WHEN** the user opens the book
- **THEN** the reader reports that the file is empty

#### Scenario: Missing or unreadable PDF
- **GIVEN** the PDF file cannot be stat-ed or read so the native size probe fails
- **WHEN** the user opens the book
- **THEN** the reader reports that the file is missing or unreadable rather than claiming the PDF engine received zero bytes

#### Scenario: Missing file for a synced-without-file book
- **GIVEN** a book is marked as synced without a local file and its PDF is classified as missing or unreadable
- **WHEN** the reader reports the classified failure
- **THEN** the synced-book "file could not be downloaded" message is preserved rather than showing a generic engine failure

#### Scenario: PDF data not provided for an in-memory path
- **GIVEN** the reader opens a virtual/in-memory PDF path without provided `pdfData`
- **WHEN** the engine rejects the request
- **THEN** the reader reports the classified `data_not_provided` failure and logs it rather than leaving only local component error state

### Requirement: PDF import metadata and cover extraction are observable
PDF metadata and cover extraction SHALL work for valid PDFs on the supported runtime baseline and SHALL log extraction failures instead of silently swallowing them.

#### Scenario: Valid PDF extracts metadata and cover during import
- **GIVEN** a valid PDF with embedded metadata and a renderable first page
- **WHEN** the PDF is imported into the library
- **THEN** the library applies the embedded metadata under existing title rules and stores a cover rendered from the first page

#### Scenario: Extraction failure leaves a diagnostic record
- **GIVEN** PDF metadata or cover extraction fails while importing a book
- **WHEN** the library falls back to filename metadata or a generated cover
- **THEN** a diagnostic log entry records the extraction failure and the PDF's non-zero size

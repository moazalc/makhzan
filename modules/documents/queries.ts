import "server-only";
import {
  listDocuments,
  getDocumentUploaders,
  getVisibleTypes,
  type ListDocumentsParams,
} from "./service";

// Read wrappers for Server Components, so the page never touches the data layer
// directly (architecture §3).

export function getDocuments(params: ListDocumentsParams) {
  return listDocuments(params);
}

/** Everything the filter chips are built from, in one call. */
export function getDocumentFilterOptions() {
  return Promise.all([getVisibleTypes(), getDocumentUploaders()]).then(
    ([types, uploaders]) => ({ types, uploaders }),
  );
}

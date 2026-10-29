import { clear, createStore, del, entries, get, set } from "idb-keyval";

export interface SharedDraft {
  title: string;
  text: string;
  url: string;
  files: File[];
  createdAt: number;
}

const store = createStore("datacenter-pending-shares", "drafts");
const lifetime = 24 * 60 * 60 * 1000;

export async function expireSharedDrafts() {
  const drafts = await entries<string, SharedDraft>(store);
  await Promise.all(
    drafts
      .filter(([, draft]) => Date.now() - draft.createdAt > lifetime)
      .map(([id]) => del(id, store)),
  );
}

export async function saveSharedDraft(draft: SharedDraft) {
  await expireSharedDrafts();
  const id = crypto.randomUUID();
  await set(id, draft, store);
  return id;
}

export async function readSharedDraft(id: string) {
  const draft = await get<SharedDraft>(id, store);
  if (draft && Date.now() - draft.createdAt <= lifetime) return draft;
  await del(id, store);
  return undefined;
}

export const removeSharedDraft = (id: string) => del(id, store);
export const clearSharedDrafts = () => clear(store);

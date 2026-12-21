/** What this browser has saved under a key, or saved back when the product was called Kestrel. */
export const saved = (key: string) => localStorage.getItem(key) ?? localStorage.getItem(key.replace('kastrel.', 'kestrel.'))

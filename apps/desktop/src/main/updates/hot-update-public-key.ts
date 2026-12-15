/**
 * Embedded Ed25519 SPKI public key used to verify signed hot-update manifests (`hot-update-mac.json`).
 * The corresponding private signing key stays strictly outside the repository under `~/.config/designpod/`.
 */
export const HOT_UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAWuVwehv2H0hZceBnUGFEdAqokiTXgS8lh1o/8YN5lLY=
-----END PUBLIC KEY-----`;

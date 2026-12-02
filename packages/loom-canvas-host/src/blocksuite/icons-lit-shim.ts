// Compatibility shim: @blocksuite/affine-components@0.19.5 imports the upstream typo
// `CheckBoxCkeckSolidIcon`, which @blocksuite/icons@2.2.17 fixed to `CheckBoxCheckSolidIcon`.
export * from "@blocksuite/icons/dist/lit.mjs";
// @ts-expect-error -- `@blocksuite/icons/dist/lit.mjs` ships ESM without a matching .d.mts declaration.
export { CheckBoxCheckSolidIcon as CheckBoxCkeckSolidIcon } from "@blocksuite/icons/dist/lit.mjs";

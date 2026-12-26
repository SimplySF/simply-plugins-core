import { Comment, CommentTag, Converter, ReflectionKind } from 'typedoc';

export const PRIMARY_GROUP = 'Primary functions';

/**
 * A TypeDoc plugin that puts the named functions in their own group on a package's API index page.
 * It adds the `@group` tag at build time, so the packages' source needs no docs-site-only tags.
 *
 * Throws, failing the site build, when a name isn't one of the package's exported functions.
 */
export function primaryFunctionsPlugin(pkg, names) {
  return (app) => {
    app.converter.on(Converter.EVENT_RESOLVE_BEGIN, ({ project }) => {
      const exported = project.children ?? [];
      // starlight-typedoc leaves a package's Functions out of the sidebar when the group is empty, so
      // a package whose functions are all primary keeps the plain group.
      const allPrimary = exported.every(
        (child) => child.kind !== ReflectionKind.Function || names.includes(child.name),
      );

      for (const name of names) {
        // A constant with a `plan`/`apply` pair, like simply-aep-core's generators, has no signatures.
        const reflection = exported.find((child) => child.name === name);
        if (!reflection) {
          throw new Error(`site/primary-functions.mjs lists "${name}", but ${pkg} doesn't export it.`);
        }
        if (allPrimary) continue;
        for (const target of reflection.signatures ?? [reflection]) {
          target.comment ??= new Comment();
          target.comment.blockTags.push(new CommentTag('@group', [{ kind: 'text', text: PRIMARY_GROUP }]));
        }
      }
    });
  };
}

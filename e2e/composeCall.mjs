/** How the harness calls `docker compose`, apart so that it can be tested. */

/** The only project the harness may start, and delete with its data. */
const PROJECT = "agribid-e2e";

/**
 * A `docker compose` call that can only reach the throwaway project on the
 * local daemon: `COMPOSE_PROJECT_NAME` would otherwise override the file's
 * name, and `down --volumes` would then delete that project instead.
 *
 * @param {Record<string, string | undefined>} env - The caller's environment
 * @param {string} file - The compose file
 * @param {string[]} args - The compose command
 * @returns {{args: string[], env: Record<string, string | undefined>}} Arguments
 * and environment for `docker`
 */
export function composeCall(env, file, args) {
  return {
    args: ["compose", "--project-name", PROJECT, "-f", file, ...args],
    env: Object.fromEntries(
      Object.entries(env).filter(
        ([name]) => !/^(COMPOSE_|DOCKER_HOST$|DOCKER_CONTEXT$)/i.test(name)
      )
    ),
  };
}

/** How the harness calls `docker compose`, apart so that it can be tested. */

/** The only projects the harness may start, and delete with their data. */
const PROJECTS = new Set(["agribid-e2e", "agribid-load"]);

/**
 * A `docker compose` call that can only reach a throwaway project on the
 * local daemon: `COMPOSE_PROJECT_NAME` would otherwise override the file's
 * name, and `down --volumes` would then delete that project instead.
 *
 * @param {Record<string, string | undefined>} env - The caller's environment
 * @param {string} file - The compose file
 * @param {string[]} args - The compose command
 * @param {string} [project] - `agribid-e2e` (browser tests) or `agribid-load`
 * @returns {{args: string[], env: Record<string, string | undefined>}} Arguments
 * and environment for `docker`
 */
export function composeCall(env, file, args, project = "agribid-e2e") {
  if (!PROJECTS.has(project))
    throw new Error(`Refusing to run: ${project} is not a throwaway project`);
  return {
    args: ["compose", "--project-name", project, "-f", file, ...args],
    env: Object.fromEntries(
      Object.entries(env).filter(
        ([name]) => !/^(COMPOSE_|DOCKER_HOST$|DOCKER_CONTEXT$)/i.test(name)
      )
    ),
  };
}

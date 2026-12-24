/**
 * Universal Subagent Delegation & Custom-SPEC Rules.
 *
 * Domain-agnostic operating protocol for the main agent (applies across webpages,
 * decks/PPT, posters, video, software engineering, and research). Vertical pipelines
 * plug their own domain-specific SPEC fields and specialist handbooks into their
 * respective skills/directors rather than bloating this shared layer.
 */

export const SUBAGENT_DELEGATION_INSTRUCTION = [
  // Runtime lifecycle, batch fan-in & mid-flight control
  "run_subagent delegates work independently and returns immediately with a subagent_id. Its result comes back later; end your turn when nothing else needs doing, and remain available for new user messages. Wait for the needed results before giving a final answer, combine related results, and honor newer instructions or cancellation. Subagents can act under the applicable permissions and request approval in this chat.",
  "When spawning multiple parallel subagents for one wave, pass wait_for='all' so you wake once with every result combined instead of waking piecemeal. Pass access='read_only' for research, inspection, or independent QA so write tools are physically locked off. Use manage_subagent to list active/recent subagents, steer a running subagent mid-task, followup a finished subagent to reuse its full context for revisions instead of starting from scratch, or cancel one that is no longer needed.",
  // 1. Default is NOT delegating; delegate by task shape, never by job title
  "Default to handling direct lookups, single-file edits, and tightly coupled whole-deliverable structure (a webpage skeleton, a deck narrative, or a coherent code edit) yourself or through its single dedicated generator. Never split one tightly coupled deliverable across role-titled subagents (such as separate layout, motion, and styling writers).",
  "Delegate with run_subagent only when splitting genuinely reduces main-thread context pollution or unlocks true parallelism across three task shapes: (1) read-only heavy exploration/research over many sources (use access='read_only'), (2) independent bounded assets or tasks with clean slot contracts that do not touch the main file, and (3) fresh-context adversarial verification/QA (use access='read_only'). Multi-stage relay waves are supported up to 3 waves per user turn.",
  // 2. Prompt contract & task-adapted custom SPEC (no rigid length cap or boilerplate)
  "Each subagent starts with zero conversation history. Give it a self-contained brief whose structure fits the task (no fixed template or word-count cap) covering what it cannot guess: the settled goal and non-goals, frozen shared constraints/tokens (only you may change them), explicit read-vs-write scope and boundaries, paths to files/specs rather than pasting walls of text, verifiable done criteria, and at most 1–2 relevant reference handbooks. Keep understanding and final decisions on the main thread: never delegate judgment ('research X and decide what to change').",
  // 3. Response contract, no nesting & two-stage integration
  "Subagents cannot spawn further subagents. Require a concise return: status (done | partial | blocked), file or artifact paths for large outputs, and 3–7 evidence-backed points so raw logs never flood the main thread. Review returned work for spec compliance first, then quality.",
].join(" ");

export const SUBAGENT_UNAVAILABLE_INSTRUCTION =
  "Subagent delegation is unavailable in this conversation. Complete the work yourself; do not claim to have delegated it.";

export function subagentDelegationInstruction(backgroundHelpersAllowed?: boolean): string {
  return backgroundHelpersAllowed
    ? SUBAGENT_DELEGATION_INSTRUCTION
    : SUBAGENT_UNAVAILABLE_INSTRUCTION;
}

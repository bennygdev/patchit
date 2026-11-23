// OSV ecosystems may carry a release after a colon ("Debian:12"); packages match on the base name
export const baseEcosystem = (ecosystem: string): string => ecosystem.split(":")[0] ?? ecosystem;

// Call with a verified Auth identity. This check protects platform operations and
// premium render settings independently of customer billing.
export function isPlatformAdmin(user: { email?: string }) {
  return user.email?.toLowerCase() === "abhuluimendestiny@gmail.com";
}

export function isPaidGenerationEnabled() {
  return true;
}

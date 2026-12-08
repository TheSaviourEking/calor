// Inline <head> script body (no <script> tags). Keep the text constant so a CSP hash would work.
export const AGE_HEAD_SCRIPT =
  "try{if(/(?:^|;\\s*)calor_age_verified=[^;]/.test(document.cookie))document.documentElement.setAttribute('data-adult','')}catch(e){}"

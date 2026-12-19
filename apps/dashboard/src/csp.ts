// The Content-Security-Policy for a page request. Scripts and styles run only with this request's nonce
// (Next.js applies it to its own scripts, so there is no inline script without one). Nothing is loaded from
// another origin, and the page cannot be framed.
export function contentSecurityPolicy(nonce: string, dev: boolean, payment = false): string {
  // The pay screen, and only it, may load Razorpay's payment form: its script, its frame and its own requests.
  const rz = payment
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}${rz ? ' https://checkout.razorpay.com' : ''}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    `img-src 'self' blob: data:${rz ? ' https://*.razorpay.com' : ''}`,
    `font-src 'self'`,
    `connect-src 'self'${rz ? ' https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com' : ''}`,
    ...(rz ? [`frame-src https://api.razorpay.com https://checkout.razorpay.com`] : []),
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'${rz ? ' https://api.razorpay.com' : ''}`,
    `frame-ancestors 'none'`,
  ].join('; ')
}

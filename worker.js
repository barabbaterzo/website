/* The site is static (served from ASSETS). The contact form was removed:
   the old contact page and API now point to the email under the bio. */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/contact.html' || url.pathname === '/contact' || url.pathname === '/contact/')
      return Response.redirect(url.origin + '/philosophy.html#contact', 301);

    if (url.pathname === '/api/contact')
      return new Response('Gone', { status: 410 });

    return env.ASSETS.fetch(request);
  }
};

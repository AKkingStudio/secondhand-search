// eBay helper for Secondhand search. Runs as a free Cloudflare Worker.
// It keeps your eBay keys private and sends search results to your page.
//
// Never type your keys into this file, because the file is public.
// Add them in Cloudflare as two Secrets named EBAY_ID and EBAY_SECRET.

const PAGE = 'https://akkingstudio.github.io';
let token = '', expires = 0;

async function getToken(env) {
  if (token && Date.now() < expires) return token;
  const r = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + btoa(env.EBAY_ID + ':' + env.EBAY_SECRET),
    },
    body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope'),
  });
  if (!r.ok) throw new Error('eBay did not accept the keys');
  const d = await r.json();
  token = d.access_token;
  expires = Date.now() + (d.expires_in - 120) * 1000;
  return token;
}

export default {
  async fetch(request, env) {
    const reply = (data, status = 200) => new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': PAGE, Vary: 'Origin' },
    });
    if (request.method !== 'GET') return reply({ error: 'Not allowed' }, 405);
    if (request.headers.get('Origin') !== PAGE) return reply({ error: 'Only the Secondhand search page can use this' }, 403);

    const p = new URL(request.url).searchParams;
    const digits = (k) => (p.get(k) || '').replace(/\D/g, '').slice(0, 7);
    const q = (p.get('q') || '').trim().slice(0, 100);
    if (!q) return reply({ error: 'Type something to search for' }, 400);

    const lo = digits('lo'), hi = digits('hi'), zip = digits('zip').slice(0, 5);
    const filters = [];
    if (lo || hi) filters.push(`price:[${lo}..${hi}]`, 'priceCurrency:USD');
    if (p.get('pickup') === '1' && zip.length === 5) {
      filters.push('pickupCountry:US', 'pickupPostalCode:' + zip, 'pickupRadius:' + (digits('mi') || 30),
        'pickupRadiusUnit:mi', 'deliveryOptions:{SELLER_ARRANGED_LOCAL_PICKUP}');
    } else {
      filters.push('buyingOptions:{FIXED_PRICE|AUCTION|BEST_OFFER}');
    }
    const s = new URLSearchParams({ q, limit: '24', filter: filters.join(',') });
    const sort = { new: 'newlyListed', low: 'price' }[p.get('sort')];
    if (sort) s.set('sort', sort);

    try {
      const r = await fetch('https://api.ebay.com/buy/browse/v1/item_summary/search?' + s, {
        headers: { Authorization: 'Bearer ' + (await getToken(env)), 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
      });
      if (!r.ok) return reply({ error: 'eBay returned error ' + r.status }, 502);
      const d = await r.json();
      return reply({
        items: (d.itemSummaries || []).map((i) => {
          const price = i.price || i.currentBidPrice || {};
          return {
            title: i.title, url: i.itemWebUrl, img: i.image ? i.image.imageUrl : '',
            price: price.value || '', cond: i.condition || '',
            place: i.itemLocation ? [i.itemLocation.city, i.itemLocation.stateOrProvince].filter(Boolean).join(', ') : '',
          };
        }),
      });
    } catch (e) {
      return reply({ error: e.message }, 502);
    }
  },
};

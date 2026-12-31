// Fills an empty Gitea with 40 repositories and 279 issues, always the same ones.
const { GITEA, GITEA_TOKEN } = process.env;

let seed = 20261231;
const draw = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pick = (all) => all[Math.floor(draw() * all.length)];

async function api(method, path, body) {
  const headers = { authorization: `token ${GITEA_TOKEN}`, 'content-type': 'application/json' };
  const how = { method, headers, body: body && JSON.stringify(body) };
  const answer = await fetch(`${GITEA}/api/v1${path}`, how);
  if (!answer.ok) throw new Error(`${method} ${path} ${answer.status} ${await answer.text()}`);
  return answer.json();
}

const names =
  'billing-api,ledger,invoice-pdf,payments-gateway,refunds-worker,shipping-rates,label-printer,warehouse-sync,stock-alerts,cart-service,checkout-web,search-index,recommendations,image-resizer,email-templates,sms-sender,push-notifier,auth-service,session-store,user-profiles,address-book,tax-rules,currency-rates,coupon-engine,gift-cards,loyalty-points,review-moderation,support-inbox,chat-widget,status-page,feature-flags,audit-log,backup-runner,metrics-agent,log-shipper,deploy-scripts,terraform-modules,design-system,mobile-app,storefront'.split(
    ',',
  );
const things =
  'the retry queue,dark mode,the CSV export,large uploads,the nightly job,time zones,the health check,empty results,the config loader,old browsers,the admin page,pagination,the rate limiter,German umlauts,the Docker image,session cookies,the changelog,keyboard focus'.split(
    ',',
  );
const verbs =
  'Crash in,Speed up,Document,Wrong total in,Add tests for,Timeout in,Clean up,Support,Flaky behaviour of,Remove'.split(
    ',',
  );
const colors = { bug: '#d73a4a', feature: '#0e8a16', docs: '#0075ca' };

await api('POST', '/orgs', { username: 'northwind', full_name: 'Northwind Shop' });
for (const name of names) {
  const description = `${name.replaceAll('-', ' ')} of the shop`;
  const repo = { name, auto_init: true, default_branch: 'main', description };
  await api('POST', '/orgs/northwind/repos', repo);
  const at = `/repos/northwind/${name}`;
  const labels = {};
  for (const [label, color] of Object.entries(colors)) {
    labels[label] = (await api('POST', `${at}/labels`, { name: label, color })).id;
  }
  const count = 3 + Math.floor(draw() * 9);
  for (let nth = 0; nth < count; nth++) {
    const label = pick(['bug', 'bug', 'feature', 'docs']);
    const title = `${pick(verbs)} ${pick(things)}`;
    const body = `Seen by ${pick(['Ada', 'Bo', 'Cy', 'Dee'])} on ${pick(['Monday', 'Tuesday', 'Friday'])}.`;
    const issue = { title, body, labels: [labels[label]] };
    const { number } = await api('POST', `${at}/issues`, issue);
    if (draw() <= 0.3) await api('PATCH', `${at}/issues/${number}`, { state: 'closed' });
  }
}

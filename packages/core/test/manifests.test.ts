import { describe, expect, it } from 'vitest';
import { agent, owner, setup } from './setup.ts';

const code = (inside: string, site = 'linkedin.com') =>
  `import { email, image, phone, site } from 'matcha';\nexport default site('${site}', { ${inside} });\n`;

describe('manifests', () => {
  it('are written for an agent that only says what to hide', async () => {
    const { matcha, manifests } = setup();
    expect(await matcha.call(owner, 'manifest', {})).toEqual({ manifests: [] });
    const first = await matcha.call(owner, 'censor', {
      ...{ site: 'https://www.linkedin.com/feed', things: ['image'] },
    });
    expect(first).toMatchObject({ site: 'linkedin.com', hides: ['image everywhere'] });
    expect(first.place).toBe('a file for linkedin.com');
    const more = { site: 'linkedin.com', things: ['email', 'image', 'email'] as const };
    const second = await matcha.call(owner, 'censor', { ...more, things: [...more.things] });
    expect(second.hides).toEqual(['image everywhere', 'email everywhere']);
    expect(manifests.get('linkedin.com')).toBe(`import { email, image, site } from 'matcha';

export default site('linkedin.com', {
  everywhere: [image.hide(), email.hide()],
});
`);
    const before = manifests.get('linkedin.com');
    await matcha.call(owner, 'censor', { site: 'linkedin.com', things: ['email'] });
    expect(manifests.get('linkedin.com')).toBe(before);
    // With their code, but only when someone asks for one.
    const all = (await matcha.call(owner, 'manifest', {})).manifests;
    expect(all[0]).not.toHaveProperty('code');
    const { manifests: one } = await matcha.call(owner, 'manifest', { site: 'uk.linkedin.com' });
    expect(one).toMatchObject([{ site: 'linkedin.com', code: before }]);
    expect(await matcha.call(owner, 'manifest', { site: 'a.test' })).toEqual({ manifests: [] });
  });

  it('lose nothing when a few agents add to one at the same time', async () => {
    const { matcha } = setup();
    const things = ['image', 'email', 'phone'] as const;
    const hide = (thing: (typeof things)[number]) =>
      matcha.call(owner, 'censor', { site: 'linkedin.com', things: [thing] });
    const wrong = matcha.call(owner, 'manifest.set', { code: code('eval()') });
    await Promise.all([...things.map(hide), expect(wrong).rejects.toThrow('Line 2')]);
    const { manifests } = await matcha.call(owner, 'manifest', { site: 'linkedin.com' });
    expect(manifests[0]?.hides).toEqual(things.map((thing) => `${thing} everywhere`));
  });

  it('can be made by hand, and Matcha leaves them as they are', async () => {
    const { matcha, manifests } = setup();
    const mine = code(`pages: { '/in/{person}': { photo: image.linksTo('/in/*').hide() } }`);
    const { hides } = await matcha.call(owner, 'manifest.set', { code: mine });
    expect(hides).toEqual([expect.stringContaining('/in/{person}')]);
    expect(manifests.get('linkedin.com')).toBe(mine);
    const adding = matcha.call(owner, 'censor', { site: 'linkedin.com', things: ['email'] });
    await expect(adding).rejects.toMatchObject({
      message: expect.stringContaining('Put email.hide() in its "everywhere"'),
      next: 'manifest linkedin.com',
    });
    expect(manifests.get('linkedin.com')).toBe(mine);
    await expect(matcha.call(owner, 'manifest.set', { code: 'eval("1")' })).rejects.toMatchObject({
      code: 'BAD_INPUT',
      message: expect.stringContaining('Line 1'),
    });
  });

  it('can hide more, and only a person can make them hide less', async () => {
    const { matcha, manifests } = setup();
    const set = (inside: string) => matcha.call(owner, 'manifest.set', { code: code(inside) });
    await set('everywhere: [image.hide(), email.hide()]');
    for (const less of [
      '',
      'everywhere: [image.hide()]',
      `pages: { '/in/*': { email: email.hide() } }`,
    ]) {
      await expect(set(less), less).rejects.toMatchObject({
        code: 'NEEDS_PERSON',
        message: expect.stringMatching(/email.*Only a person decides that.*a file for linkedin/s),
      });
    }
    await set('everywhere: [phone.hide(), email.hide(), image.hide()]');
    expect(manifests.get('linkedin.com')).toContain('phone.hide()');
  });

  it('that have a mistake are for a person too', async () => {
    const { matcha, manifests } = setup();
    manifests.set('a.test', code('everywhere: [image.hide(]', 'a.test'));
    manifests.set('b.test', code('everywhere: [image.hide()]', 'c.test'));
    const { manifests: all } = await matcha.call(owner, 'manifest', {});
    expect(all).toMatchObject([
      { site: 'a.test', hides: [], problem: expect.stringContaining('Line 2') },
      { site: 'b.test', hides: [], problem: expect.stringContaining('it is for c.test') },
    ]);
    // Nobody knows what it hides, so nobody knows if this is less.
    for (const [name, input] of [
      ['manifest.set', { code: code('everywhere: [email.hide()]', 'a.test') }],
      ['censor', { site: 'a.test', things: ['email'] }],
    ] as const) {
      await expect(matcha.call(owner, name, input)).rejects.toMatchObject({ code: 'NEEDS_PERSON' });
    }
  });

  it('hold for all environments, so a key for some of them can not change one', async () => {
    const { matcha, manifests, start } = setup();
    const input = { site: 'a.test', things: ['image' as const] };
    await expect(matcha.call(agent, 'censor', input)).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    const set = matcha.call(agent, 'manifest.set', { code: code('', 'a.test') });
    await expect(set).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    expect(manifests.size).toBe(0);
    // It may know why it does not see something.
    expect(await matcha.call(agent, 'manifest', {})).toEqual({ manifests: [] });
    await matcha.call(owner, 'censor', input);
    await matcha.call(agent, 'look', { tab: 't1' });
    const rulings = await start.mock.calls[0]?.[0].manifests();
    expect(rulings).toEqual([{ site: 'a.test', everywhere: [{ hide: 'image' }], pages: [] }]);
    // One that is new counts at once.
    await matcha.call(owner, 'censor', { site: 'b.test', things: ['email'] });
    expect(await start.mock.calls[0]?.[0].manifests()).toHaveLength(2);
  });
});

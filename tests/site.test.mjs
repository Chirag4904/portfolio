import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pages } from '../src/pages.mjs';
import { build, outputRoot } from '../scripts/build.mjs';
import { createPreviewServer } from '../scripts/dev.mjs';

let server, base;
before(async()=>{
  await build();
  server=createPreviewServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  base=`http://127.0.0.1:${server.address().port}`;
});
after(async()=>{await new Promise(resolve=>server.close(resolve));});

test('every generated page has valid local destinations, unique IDs, and a single main heading', async()=>{
  for(const [path,render] of pages) {
    const html=render();
    assert.equal((html.match(/<h1[ >]/g)||[]).length,1,path);
    assert.equal((html.match(/<main[ >]/g)||[]).length,1,path);
    const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
    assert.equal(new Set(ids).size,ids.length,`duplicate IDs in ${path}`);
    for(const [,url] of html.matchAll(/(?:href|src|data)="(\/[^" ]*|#[^"]*)"/g)) {
      const [pathname,anchor]=url.split('#');
      let file=pathname ? resolve(outputRoot,`.${pathname}`) : resolve(outputRoot,path);
      if((await stat(file)).isDirectory()) file=resolve(file,'index.html');
      assert.ok((await stat(file)).isFile(),`${path}: ${url}`);
      if(anchor) assert.ok((await readFile(file,'utf8')).includes(`id="${anchor}"`),`missing anchor ${url}`);
    }
  }
});

test('server returns pages, the original PDF, and real missing-page status', async()=>{
  for(const path of ['/','/projects/letzgo/','/projects/popin/','/projects/ez-allocate/','/resume/']) {
    const response=await fetch(base+path);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/text\/html/);
  }
  const pdf=await fetch(base+'/assets/chirag-aggarwal-resume.pdf');
  assert.equal(pdf.status,200);
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  assert.equal((await pdf.text()).slice(0,5),'%PDF-');
  assert.equal((await fetch(base+'/does-not-exist')).status,404);
});

test('preview rejects malformed paths, traversal, and writes',async()=>{
  assert.equal((await fetch(base+'/%E0%A4%A')).status,400);
  assert.equal((await fetch(base+'/%2e%2e%2fpackage.json')).status,403);
  assert.equal((await fetch(base+'/',{method:'POST'})).status,405);
});

test('preview streams guide greetings and reserves chat for POST', async () => {
  const chat = await fetch(base + '/api/chat', {
    method: 'POST',
    headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Hello' }),
  });
  assert.equal(chat.status, 200);
  assert.match(chat.headers.get('content-type'), /application\/x-ndjson/);
  assert.match(await chat.text(), /Want to start with LetzGo/);
  const invalid = await fetch(base + '/api/chat');
  assert.equal(invalid.status, 405);
  assert.equal(invalid.headers.get('allow'), 'POST');
});

test('content preserves project order and qualified ownership',()=>{
  const home=pages.get('index.html')();
  assert.ok(home.indexOf('01 — LETZGO')<home.indexOf('02 — POPIN'));
  assert.equal((home.match(/class="project-feature /g)||[]).length,2);
  assert.match(pages.get('projects/ez-allocate/index.html')(),/college team project/);
  assert.match(pages.get('projects/letzgo/index.html')(),/Candidates move through four filtering stages/);
  assert.match(home,/I want to build something that matters/);
  assert.equal((home.match(/data-thought="/g)||[]).length,3);
  assert.equal((home.match(/data-thought-select="/g)||[]).length,3);
});

test('the Popin map is walkable only on the project page', () => {
  const mapTag = /<figure class="city-scene scene"[^>]+>/;
  assert.doesNotMatch(pages.get('index.html')().match(mapTag)[0], /data-scout-path/);
  assert.match(pages.get('projects/popin/index.html')().match(mapTag)[0], /data-scout-path/);
});


test('résumé is readable without an embedded viewer and retains the original PDF',()=>{
  const html=pages.get('resume/index.html')();
  for(const text of ['HERE Technologies','Payatu','LetzGo','Popin','Bennett University']) assert.ok(html.includes(text));
  for(const text of ['70% of queries met the ≥ 0.8 confidence threshold','Full-Stack Intern','200-user Gatling load tests']) assert.ok(html.includes(text));
  for(const text of ['REST API (Intermediate)','HackerRank','TestDome','c14d158076fc4b14bbb75b929497bdd1']) assert.ok(html.includes(text));
  assert.doesNotMatch(html,/<object/);
  assert.match(html,/href="\/assets\/chirag-aggarwal-resume\.pdf" download=/);
  assert.match(html,/href="https:\/\/www\.hackerrank\.com\/certificates\/abef2df5048c"/);
});


test('private note form is available with a required message and valid destination',()=>{
  for(const page of ['index.html','resume/index.html']) {
    const html=pages.get(page)();
    assert.match(html,/action="https:\/\/formsubmit\.co\/aggarwalchirag4904@gmail\.com" method="post"/);
    assert.match(html,/<textarea[^>]*name="message"[^>]*required/);
    assert.match(html,/https:\/\/chiragaggarwal\.cloud\/thank-you\//);
  }
  assert.ok(pages.has('thank-you/index.html'));
});

test('search engines get a clear identity, share images, and no thin pages', async()=>{
  const home=pages.get('index.html')();
  assert.match(home,/<title>Chirag Aggarwal \| Backend Software Engineer, Mumbai<\/title>/);
  assert.match(home,/<h1>Chirag<span class="sr-only"> Aggarwal, Backend Software Engineer<\/span>/);
  const data=JSON.parse(home.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  const person=data['@graph'].find(node=>node['@type']==='Person');
  assert.equal(person.name,'Chirag Aggarwal');
  assert.deepEqual(person.sameAs,['https://github.com/Chirag4904','https://www.linkedin.com/in/chirag-aggarwal-bu']);
  for(const [path,image] of [['index.html','home'],['projects/letzgo/index.html','letzgo'],['projects/popin/index.html','popin'],['projects/ez-allocate/index.html','ez-allocate'],['resume/index.html','home']]) {
    const html=pages.get(path)();
    assert.ok(html.includes(`<meta property="og:image" content="https://chiragaggarwal.cloud/assets/og/${image}.jpg">`),path);
    assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'),path);
    assert.ok((await stat(resolve(outputRoot,`assets/og/${image}.jpg`))).isFile(),image);
    assert.doesNotMatch(html,/name="robots"/,path);
  }
  for(const [path,name] of [['projects/letzgo/index.html','LetzGo'],['projects/popin/index.html','Popin'],['projects/ez-allocate/index.html','EZ-Allocate']]) {
    const html=pages.get(path)();
    assert.match(html,new RegExp(`<h1><span class="sr-only">${name}, `),path);
    const graph=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph'];
    assert.deepEqual(graph.map(node=>node['@type']),['CreativeWork','BreadcrumbList'],path);
  }
  assert.doesNotMatch(pages.get('index.html')()+pages.get('projects/popin/index.html')(),/popin\.city/);
  assert.match(pages.get('thank-you/index.html')(),/<meta name="robots" content="noindex">/);
  const notFound=pages.get('404.html')();
  assert.match(notFound,/<meta name="robots" content="noindex">/);
  assert.doesNotMatch(notFound,/rel="canonical"|og:url/);
  const sitemap=await readFile(resolve(outputRoot,'sitemap.xml'),'utf8');
  assert.doesNotMatch(sitemap,/thank-you/);
  assert.equal((sitemap.match(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/g)||[]).length,(sitemap.match(/<loc>/g)||[]).length);
});

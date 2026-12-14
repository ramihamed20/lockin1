import { test, expect } from '@playwright/test';
for(const [locale,width,height] of [['ar',390,844],['en',1024,768]]) test(`profile companion selection, XP and reader stay connected in ${locale}`,async({page},testInfo)=>{
 await page.setViewportSize({width,height});
 await page.addInitScript(locale=>localStorage.setItem('lock-in.locale',locale),locale);
 await page.route('**/api/v1/catalog/documents/**',r=>r.fulfill({json:{version_id:'test-version',results:[]}}));
 await page.goto('/e2e/fixtures/profile-companion/');
 const card=page.locator('.profile-companion-card');
 const girl=card.getByRole('button',{name:'Starsea',exact:true});
 await girl.click();
 await expect(girl).toHaveAttribute('aria-pressed','true');
 await expect(card.getByRole('progressbar')).toHaveAttribute('value','125');
 await expect(card.getByRole('progressbar')).toHaveAttribute('max','300');
 // Selection is now directly on the profile card, not a duplicate drawer.
 await expect(page.locator('.study-companion-preferences')).toHaveCount(0);
 await card.getByRole('button',{name:'Starmo',exact:true}).click();
 await expect(card.getByRole('button',{name:'Starmo',exact:true})).toHaveAttribute('aria-pressed','true');
 await girl.click();
 await card.getByRole('button',{name:locale==='ar'?'احتفال':'Celebrate',exact:true}).click();
 await expect(card.locator('.study-companion-character')).toHaveAttribute('data-state','saved');
 await card.getByRole('button',{name:locale==='ar'?'تفكير':'Think',exact:true}).click();
 await expect(card.locator('.study-companion-character')).toHaveAttribute('data-state','thinking');
 await expect(card.getByRole('progressbar')).toHaveAttribute('value','125');
 await page.reload();
 await expect(girl).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Switch account'}).click();
 await expect(card.getByRole('button',{name:'Starmo',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Switch account'}).click();
 await expect(girl).toHaveAttribute('aria-pressed','true');
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(card.locator('canvas')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:testInfo.outputPath(`profile-companion-${locale}.png`)});
});

test('unavailable XP does not appear as zero progress',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.addInitScript(()=>localStorage.setItem('lock-in.locale','en'));
 await page.route('**/api/v1/catalog/documents/**',r=>r.fulfill({json:{version_id:'test-version',results:[]}}));
 await page.goto('/e2e/fixtures/profile-companion/?unavailable');
 const card=page.locator('.profile-companion-card');
 await expect(card.getByRole('progressbar')).toHaveCount(0);
 await expect(card.getByRole('status')).toHaveText('XP is unavailable');
 await card.getByRole('button',{name:'Starsea',exact:true}).focus();
 await page.keyboard.press('Enter');
 await expect(card.getByRole('button',{name:'Starsea',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('Living motion renders source pixels and releases canvas when motion is reduced', async ({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>localStorage.setItem('lock-in.locale','en'));
 await page.route('**/api/v1/catalog/documents/**',r=>r.fulfill({json:{version_id:'test-version',results:[]}}));
 await page.goto('/e2e/fixtures/profile-companion/');
 const card=page.locator('.profile-companion-card');
 const character=card.locator('.study-companion-character');
 await expect(character).toHaveAttribute('data-engine','living');
 await expect.poll(async()=>character.locator('canvas').evaluate(canvas=>{
  const bytes=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
  let opaque=0; for(let i=3;i<bytes.length;i+=4)if(bytes[i]>200)opaque++;
  return opaque;
 })).toBeGreaterThan(1000);
 await card.getByRole('button',{name:'Starsea',exact:true}).click();
 await expect(character).toHaveAttribute('data-engine','living');
 await card.getByRole('button',{name:'Celebrate',exact:true}).click();
 await expect(character).toHaveAttribute('data-state','saved');
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(character).toHaveAttribute('data-engine','still');
 await expect(character.locator('canvas')).toHaveCount(0);
 await expect(character.locator('img')).toBeVisible();
 await page.emulateMedia({reducedMotion:'no-preference'});
 await expect(character).toHaveAttribute('data-engine','living');
});

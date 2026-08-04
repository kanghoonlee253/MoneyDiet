const puppeteer = require('puppeteer');
const URL = 'http://localhost:8777/index.html';
const results = [];
const check = (name, cond, detail='') => {
  results.push({name, pass: !!cond});
  console.log(`${cond ? '✅' : '❌'} ${name}${detail ? ' — ' + detail : ''}`);
};

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 2 });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });

  // 1) 설정 모달이 처음에 뜬다 (프로필 없음)
  check('설정 모달이 처음에 표시', await page.$eval('#setupOverlay', el => !el.classList.contains('hidden')));

  // 2) 근무시간 토글
  await page.click('#moneyMode button[data-val="work"]');
  check('근무모드 → 출퇴근 필드 노출', await page.$eval('#workFields', el => !el.classList.contains('hidden')));
  await page.click('#moneyMode button[data-val="24h"]');
  check('24시간 → 필드 숨김', await page.$eval('#workFields', el => el.classList.contains('hidden')));

  // 3) 입력 후 시작 (24시간 / 남 / 30 / 175 / 70 / 월급일 25)
  await page.type('#salary', '3000000');
  await page.type('#age', '30'); await page.type('#height', '175'); await page.type('#weight', '70');
  await page.$eval('#payday', el => el.value = ''); await page.type('#payday', '25');
  await page.click('#startBtn');
  await new Promise(r => setTimeout(r, 800));

  // 4) 대시보드로 전환 (모달 닫힘)
  check('시작하기 → 대시보드 표시(모달 닫힘)', await page.$eval('#setupOverlay', el => el.classList.contains('hidden')));

  // 5) 월급 사이클 누적 = 월급 × 진행률 검증
  const data = await page.evaluate(() => {
    const num = s => Number(document.getElementById(s).textContent.replace(/[^0-9.]/g,''));
    const pct = parseFloat(document.getElementById('mPct').textContent);
    return { big: num('moneyBig'), pct, mSec: parseFloat(document.getElementById('mSec').textContent),
      mDay: num('mDay'), calBig: num('calBig'), cSec: parseFloat(document.getElementById('cSec').textContent),
      cDay: num('cDay'), calSub: document.getElementById('calSub').textContent,
      round: document.getElementById('moneyRound').textContent };
  });
  const expectedBig = 3000000 * data.pct / 100;
  check('누적금액 ≈ 월급 × 진행률', Math.abs(data.big - expectedBig) / expectedBig < 0.02,
    `표시 ${data.big} vs 기대 ${Math.round(expectedBig)} (${data.pct}%)`);
  check('만원 단위 요약 표시', /만원$/.test(data.round), data.round);

  // 6) 초당요율 × 하루초 = 하루 타일 (일관성)
  check('하루 = 초당 × 86400 일치', Math.abs(data.mSec*86400 - data.mDay)/data.mDay < 0.02,
    `${data.mSec}/s → 하루 ${data.mDay}`);

  // 7) 칼로리: BMR 남=1648.75, 초당=0.01908, 하루타일=1649
  check('BMR 하루 타일 ≈ 1649', Math.abs(data.cDay - 1649) <= 1, `${data.cDay}`);
  check('칼로리 초당 ≈ 0.0191', Math.abs(data.cSec - 0.0191) < 0.001, `${data.cSec}`);
  check('순소모 = 소모-섭취, 섭취0 표기', /0 섭취/.test(data.calSub), data.calSub);

  // 8) 실시간 증가
  const b1 = await page.$eval('#moneyBig', el => Number(el.textContent.replace(/[^0-9]/g,'')));
  await new Promise(r => setTimeout(r, 2500));
  const b2 = await page.$eval('#moneyBig', el => Number(el.textContent.replace(/[^0-9]/g,'')));
  check('월급 누적 실시간 증가', b2 > b1, `${b1} → ${b2}`);

  // 9) 음식 추가 → 리스트/카운트/순소모 반영
  await page.click('#addBtn');
  check('음식 추가 → 피커 열림', await page.$eval('#picker', el => !el.classList.contains('hidden')));
  const netBefore = await page.$eval('#calBig', el => parseInt(el.textContent));
  await page.click('#picker .food[data-i="0"]'); // 김밥 300
  await new Promise(r => setTimeout(r, 200));
  const cnt = await page.$eval('#eatCount', el => el.textContent);
  check('먹은 것 카운트 1개·300kcal', /1개.*300/.test(cnt), cnt);
  const chip = await page.$eval('#eatenList', el => el.textContent);
  check('먹은 음식 칩 표시(김밥)', /김밥/.test(chip), chip.trim());
  const netAfter = await page.$eval('#calBig', el => parseInt(el.textContent));
  check('순 소모칼로리가 섭취만큼 감소(≈300)', (netBefore - netAfter) >= 295 && (netBefore-netAfter) <= 305,
    `${netBefore} → ${netAfter}`);

  // 10) 칩 삭제
  await page.click('#eatenList .chip .x');
  await new Promise(r => setTimeout(r, 150));
  check('칩 삭제 → 0개', /0개/.test(await page.$eval('#eatCount', el => el.textContent)));

  // 11) 근무모드 계산 (재설정)
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.click('#moneyMode button[data-val="work"]');
  await page.type('#salary', '3000000');
  await page.type('#age', '30'); await page.type('#height', '175'); await page.type('#weight', '70');
  await page.$eval('#payday', el => el.value = ''); await page.type('#payday', '25');
  await page.click('#startBtn');
  await new Promise(r => setTimeout(r, 500));
  const work = await page.evaluate(() => ({
    mSec: parseFloat(document.getElementById('mSec').textContent),
    h24: 3000000 / (31*86400) // 24시간 근사 초당
  }));
  check('근무모드 초당요율이 24시간보다 큼', work.mSec > 1.5, `근무 ${work.mSec}원/s`);

  // 12) 설정 유지 (새로고침)
  await page.reload({ waitUntil: 'networkidle0' });
  await new Promise(r => setTimeout(r, 400));
  check('새로고침 후 대시보드 유지', await page.$eval('#setupOverlay', el => el.classList.contains('hidden')));

  // 13) 설정 변경 버튼
  await page.click('#editBtn');
  check('설정 변경 → 모달 재오픈', await page.$eval('#setupOverlay', el => !el.classList.contains('hidden')));

  // 14) 에러 없음
  check('JS 런타임 에러 없음', errors.length === 0, errors.join(' | ') || 'clean');

  // 스크린샷 (깨끗한 대시보드, 음식 하나 먹은 상태)
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.type('#salary', '3000000');
  await page.type('#age', '30'); await page.type('#height', '175'); await page.type('#weight', '70');
  await page.$eval('#payday', el => el.value=''); await page.type('#payday', '25');
  await page.click('#startBtn');
  await new Promise(r => setTimeout(r, 300));
  await page.click('#addBtn');
  await page.click('#picker .food[data-i="1"]');
  await page.click('#picker .food[data-i="4"]');
  await page.click('#addBtn');
  await new Promise(r => setTimeout(r, 1200));
  await page.screenshot({ path: 'verify-dashboard.png' });
  console.log('\n📸 verify-dashboard.png 저장');

  const passed = results.filter(r => r.pass).length;
  console.log(`\n===== 결과: ${passed}/${results.length} 통과 =====`);
  await browser.close();
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('스크립트 오류:', e); process.exit(2); });

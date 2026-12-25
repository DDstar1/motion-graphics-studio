import test from 'node:test';
import assert from 'node:assert/strict';
import {presetSubtitles,editedCaptions,subtitleSrt,subtitlesSchema,segmentSubtitleWords,scriptedSpeechWindows} from '../src/lib/subtitles.ts';
test('portrait and landscape preserve short sentences',()=>{
 const words=['Love','never','fails.','So','if','it','fails,',"it wasn't love."].map((text,i)=>({text,start:i*.4,end:i*.4+.3}));
 for(const portrait of [true,false]){
  const captions=presetSubtitles(words,portrait,8);
  assert.deepEqual(captions.cues.map(c=>c.text),['Love never fails.',"So if it fails, it wasn't love."]);
  assert.equal(captions.cues[0].end,1.1);assert.ok(Math.abs(captions.cues[1].start-1.2)<1e-9);
 }
 assert.equal(presetSubtitles([{text:'bad',start:NaN,end:1}],true,5).cues.length,0);
});
test('trimming removes caption portions and rebases surviving words on edited time',()=>{
 const settings=presetSubtitles([{text:'Hello.',start:1,end:3},{text:'Later.',start:4,end:5}],true,6);
 const result=editedCaptions(settings,[{start:2,end:4}],6);
 assert.deepEqual(result.map(c=>[c.text,c.start,c.end]),[['Hello.',1,2],['Later.',2,3]]);
});
test('caption validation rejects reversed, nonfinite, oversized and empty wording',()=>{
 const value=presetSubtitles([{text:'hello',start:0,end:1}],true,2);
 for(const change of [{end:0},{start:NaN},{text:''}])assert.equal(subtitlesSchema.safeParse({...value,cues:[{...value.cues[0],...change}]}).success,false);
 assert.match(subtitleSrt(value.cues),/00:00:00,000 --> 00:00:01,000/);
});

test('ElevenLabs caption words at a clip boundary belong to exactly one clip',()=>{
 const words=[{text:'Hello',start:.1,end:.8},{text:'Sometimes',start:1,end:1.5}];
 const first=segmentSubtitleWords(words,0,1),second=segmentSubtitleWords(words,1,1);
 assert.deepEqual(first.map(w=>w.text),['Hello']);assert.deepEqual(second.map(w=>w.text),['Sometimes']);assert.equal(second[0].start,0);
});

test('captions restore punctuation from matching approved speech and finish unpunctuated text',()=>{
 const words=['if','it','fails','it','wasnt','love'].map((text,i)=>({text,start:i*.4,end:i*.4+.3}));
 assert.equal(presetSubtitles(words,true,6,"If it fails, it wasn't love.").cues[0].text,"If it fails, it wasn't love.");
 assert.equal(presetSubtitles([{text:'hello',start:0,end:1}],true,2).cues[0].text,'Hello.');
 assert.equal(presetSubtitles([{text:'why?',start:0,end:1}],true,2).cues[0].text,'Why?');
 assert.equal(presetSubtitles(words,true,6,'Completely different speech.').cues[0].text,'Completely different speech.');
});

test('fast dialogue is split by character count with original word timings',()=>{
 const text="You walked into a negotiation holding a report card telling a 55 year old owner he doesn't know how to price his own property.";
 const words=text.split(' ').map((text,i)=>({text,start:i/8,end:(i+1)/8}));
 const portrait=presetSubtitles(words,true,10).cues;
 const landscape=presetSubtitles(words,false,10).cues;
 assert.ok(portrait.length>landscape.length);
 assert.ok(portrait.every(c=>c.text.length<=44));
 assert.equal(portrait.map(c=>c.text).join(' '),text);
 assert.equal(portrait[1].start,words[portrait[0].text.split(' ').length].start);
 assert.equal(portrait.at(-1).end,words.at(-1).end);
});

test('slow dialogue splits on elapsed time and pauses without adding punctuation mid-sentence',()=>{
 const words=[
  {text:'We',start:0,end:1},
  {text:'wait',start:1,end:2},
  {text:'for',start:2,end:3},
  {text:'your',start:3,end:4},
  {text:'reply.',start:5,end:6},
 ];
 assert.deepEqual(presetSubtitles(words,true,10).cues.map(c=>[c.text,c.start,c.end]),[
  ['We wait for',0,3],['your',3,4],['reply.',5,6],
 ]);
});

test('caption corrections use approved words while preserving the measured span of the line', () => {
 const spoken = 'Cheat for a second, Devin. Describe Arthur’s body language when you mentioned the kitchen remodel.';
 const approved = 'Forget the spreadsheet for a second, Devon. Describe Arthur’s body language when you mentioned the kitchen remodel.';
 const words = spoken.split(' ').map((text, i) => ({ text, start: i / 4, end: (i + 1) / 4 }));
 const original = presetSubtitles(words, true, 6, spoken).cues;
 const corrected = presetSubtitles(words, true, 6, approved).cues;
 assert.equal(corrected[0].text, 'Forget the spreadsheet for a second, Devon.');
 assert.equal(corrected[0].start, original[0].start);
 assert.equal(corrected[0].end, original[0].end);
 assert.equal(corrected[1].start, original[1].start);
 assert.equal(corrected.map(cue => cue.text).join(' '), approved);
});

test('omitted words with no measured span share an adjacent anchor without extending the line', () => {
 const words = 'I need numbers before Friday.'.split(' ').map((text, i) => ({ text, start: i / 4, end: (i + 1) / 4 }));
 const [cue] = presetSubtitles(words, true, 5, 'I need the numbers before Friday.').cues;
 assert.deepEqual([cue.text, cue.start, cue.end], ['I need the numbers before Friday.', 0, 1.25]);
});

test('caption text always comes from the approved script even with several misheard words', () => {
 const spoken = 'Arthur, I pulled every photographer with two fare blocks. Every single was listed at 2,900 and two of them include basement storage.';
 const approved = 'Arthur, I pulled every comparable two-bedroom within four blocks. Every single one is listed at twenty-nine hundred, and two of them include basement storage.';
 const words = spoken.split(' ').map((text, i) => ({ text, start: i / 5, end: (i + 1) / 5 }));
 const captions = presetSubtitles(words, true, 10, approved).cues;
 assert.equal(captions.map(cue => cue.text).join(' '), approved);
 assert.equal(captions[0].start, words[0].start);
 assert.equal(captions.at(-1).end, words.at(-1).end);
 assert.ok(captions.every(cue => cue.end > cue.start));
 assert.deepEqual(presetSubtitles(words, true, 10, '').cues, []);
 assert.deepEqual(presetSubtitles([], true, 10, approved).cues, []);
});


test('scripted speech keeps original turn boundaries through transcription errors', () => {
  const text = ['Arthur,', 'I', 'pulled', 'photographer', 'nearby.', 'Then', 'go', 'sign', 'a', 'lease.'];
  const words = text.map((word, i) => {
    const start = .125 + i * .25 + (i >= 5 ? .375 : 0);
    return { text: word, start, end: start + .125 };
  });
  const lines = ['Arthur, I pulled every comparable nearby.', 'Then go sign a lease.'];
  const windows = scriptedSpeechWindows(words, lines, 4);
  assert.deepEqual(windows.map(({text,start,end,unsafe}) => [text,start,end,unsafe]), [
    [lines[0], .125, 1.25, false], [lines[1], 1.75, 2.875, false],
  ]);
});

test('scripted speech declines unrelated transcripts and accepts short exact lines', () => {
  const words = [{ text: 'Go.', start: .25, end: .6 }, { text: 'Wait.', start: .75, end: 1.2 }];
  assert.ok(scriptedSpeechWindows(words, ['Arthur, can you hear me?'], 2)[0].unsafe);
  const windows = scriptedSpeechWindows(words, ['Go.', 'Wait.'], 1.1);
  assert.deepEqual(windows.map(({start,end,unsafe}) => [start,end,unsafe]), [[.25,.6,false],[.75,1.1,false]]);
});

// Real transcripts from 2026-12-13 clips whose ElevenLabs dialogue was skipped.
const heard = (text) => text.split(' ').map(item => { const [word, span] = item.split('@'); const [start, end] = span.split('-').map(Number); return { text: word, start, end }; });

test('spoken numerals anchor spelled-out script numbers', async () => {
  const { numberWords } = await import('../src/lib/subtitles.ts');
  assert.deepEqual(numberWords(80000), ['eighty', 'thousand']);
  assert.deepEqual(numberWords(75), ['seventy', 'five']);
  assert.deepEqual(numberWords(1250), ['one', 'thousand', 'two', 'hundred', 'fifty']);
  const clip4 = scriptedSpeechWindows(heard('80,000.@0.96-1.69 Actually@5.99-6.36 I@6.38-6.40 can@7.02-7.14 do@7.18-7.28 75.@7.30-8.15'),
    ['Eighty thousand.', 'Actually, I can do seventy five.'], 10);
  assert.equal(clip4[0].unsafe, false);
  assert.deepEqual([clip4[0].start, clip4[0].end], [0.96, 1.69]);
  assert.equal(clip4[1].unsafe, false);
  const clip6 = scriptedSpeechWindows(heard('Nothing@1.54-2.08 at@2.40-2.48 all.@2.62-2.74 Fine.@8.65-8.93 70,000.@8.95-10.51'),
    ['Nothing at all.', 'Fine, seventy thousand.'], 10.6);
  assert.equal(clip6[1].unsafe, false);
  assert.equal(clip6[1].start, 8.65);
});

test('unscripted speech before a line does not hide the line', () => {
  const [line] = scriptedSpeechWindows(heard('If@2.27-2.52 it@2.54-2.58 can\'t@2.60-2.74 you@2.76-2.88 relate@2.92-3.20 right@3.26-3.46 time,@3.48-3.72 he\'s@3.74-3.94 from@3.98-4.12 right@4.18-4.36 bite.@4.40-4.74 Exactly@5.75-6.25 within@6.29-6.61 a@6.67-6.71 stanted@6.73-7.17 tree.@7.19-7.41 So@9.20-9.32 what@9.36-9.48 is@9.54-9.60 the@9.66-9.72 real@9.76-9.94 price?@10.00-10.55'),
    ['So what is the real price?'], 10.6);
  assert.equal(line.unsafe, false);
  assert.ok(line.start >= 9.2 && line.end <= 10.6, JSON.stringify(line));
});

test('a word stretched over silence does not stretch the dialogue window', () => {
  const [line] = scriptedSpeechWindows(heard('Meet@0.26-9.27 your@9.31-9.43 new@9.47-9.67 sales@9.73-10.03 coach.@10.09-10.68'),
    ['Meet your new sales coach.'], 10.7);
  assert.equal(line.unsafe, false);
  assert.ok(Math.abs(line.start - 8.07) < 1e-9, String(line.start));
  // Captions keep the recognizer's timing.
  assert.equal(presetSubtitles(heard('Meet@0.26-9.27 your@9.31-9.43'), true, 10).cues[0].start, 0.26);
});

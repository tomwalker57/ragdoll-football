// Achievements (user: "stuff like score first time three in a row on levels"),
// shown on SETTINGS → ACHIEVEMENTS. main.js decides when each one is earned
// and calls unlock(key); they're kept in localStorage.
const KEY = 'ragdollFootball.achievements';

export const ACHIEVEMENTS = [
  // levels
  { key: 'firstGoal', name: 'Off the mark', desc: 'Score your first goal' },
  { key: 'hatTrick', name: 'Hat-trick', desc: 'Sudden death: score three levels in a row' },
  { key: 'fiveFirst', name: 'On fire', desc: 'Sudden death: score five levels in a row' },
  { key: 'perfectRun', name: 'Perfect run', desc: 'Sudden death: score every level, one go each' },
  { key: 'allLevels', name: 'Full set', desc: 'Score every level' },
  { key: 'threeStars', name: 'Three-star finish', desc: 'Get ★★★ on a level' },
  { key: 'allStars', name: 'Star player', desc: 'Get ★★★ on every level' },
  { key: 'overhead', name: 'Upside down', desc: 'Score the overhead kick level' },
  { key: 'jumpingHeader', name: 'Leap of faith', desc: 'Score the jumping header level' },
  { key: 'scissor', name: 'Scissors', desc: 'Score the scissor kick level' },
  { key: 'flyingVolley', name: 'Take off', desc: 'Score the flying volley level' },
  { key: 'skinned', name: 'Skinned him', desc: 'Take a touch: score after a touch past the defender (he never touches it)' },
  { key: 'hardLevel', name: 'No stabilisers', desc: 'Score a level on Hard' },
  { key: 'hardHatTrick', name: 'Proper footballer', desc: 'Sudden death on Hard: score three levels in a row' },
  { key: 'scramble5', name: 'Poacher', desc: 'Goalmouth scramble: score five in one minute' },
  { key: 'scramble10', name: 'Fox in the box', desc: 'Goalmouth scramble: score ten in one minute' },
  // how you scored
  { key: 'header', name: 'Head first', desc: 'Score a header' },
  { key: 'volley', name: 'Sweet volley', desc: 'Score a volley (foot, ball in the air, no bounce)' },
  { key: 'rocket', name: 'Rocket', desc: 'Score a shot at 100 km/h or more' },
  { key: 'longRange', name: 'From distance', desc: 'Score from 20 m or further out' },
  { key: 'highFlyer', name: 'High flyer', desc: 'Score with both feet 0.5 m off the grass' },
  { key: 'sliding', name: 'Get in there', desc: 'Score with a sliding or diving touch' },
  { key: 'upsideDown', name: 'Showboat', desc: 'Score with your last touch made upside down' },
  { key: 'streak5', name: 'In the zone', desc: 'Score five balls played in, in a row' },
  { key: 'handOfGod', name: 'Hand of God', desc: 'Score with a handball (the ball goes in off your hand or arm)' },
  { key: 'crossbar', name: 'Ping!', desc: 'Hit the crossbar' },
  { key: 'crossbarChallenge', name: 'Crossbar challenge', desc: 'Hit the crossbar from the edge of the box (16.5 m) or further' },
  // career (user: "some achievements for career mode and the new things we've added")
  { key: 'careerDebut', name: 'Kick-off', desc: 'Career: play your first match' },
  { key: 'careerWin', name: 'Three points', desc: 'Career: win a match' },
  { key: 'cleanSheet', name: 'Clean sheet', desc: 'Career: finish a match without conceding' },
  { key: 'giantKiller', name: 'Giant killer', desc: 'Career: win a match the bookies gave you less than a 1 in 4 chance of winning' },
  { key: 'comeback', name: 'Comeback', desc: 'Career: win a match you were losing' },
  { key: 'thrashing', name: 'Thrashing', desc: 'Career: win by four goals or more' },
  { key: 'wonderGoal', name: 'Wonder goal', desc: 'Career: score a wonder goal' },
  { key: 'showman', name: 'Showman', desc: 'Career: a celebration scoring 80 or more' },
  { key: 'fanFavourite', name: 'Fan favourite', desc: 'Career: get fan happiness to 90% or more' },
  { key: 'fiveStars', name: 'Five-star club', desc: 'Career: your club rated five stars' },
  { key: 'maxedOut', name: 'Maxed out', desc: 'Career: take a player or team upgrade to the top level' },
  { key: 'bigStadium', name: 'Built it', desc: 'Career: the stadium at the top level' },
  { key: 'seasonDone', name: 'The long haul', desc: 'Career: finish a season' },
  { key: 'topFour', name: 'Top four', desc: 'Career: finish a season in the top four' },
  { key: 'champions', name: 'Champions!', desc: 'Career: win the league' },
  { key: 'euroWin1', name: 'European nights', desc: 'Career: win a tie in the European cup' },
  { key: 'euroWin', name: 'Champions of Europe', desc: 'Career: win the European cup' },
  // in goal
  { key: 'safeHands', name: 'Safe hands', desc: 'Career: catch a shot' },
  { key: 'worldieSave', name: 'What a save', desc: 'Career: keep out a shot with an xGOT of 0.5 or more' },
  { key: 'secondSave', name: 'Second save', desc: 'Career: keep out a rebound' },
  // the rest
  { key: 'warmup', name: 'Warmed up', desc: 'Finish the warm-up' },
  { key: 'director', name: 'Director', desc: 'Save a replay' },
  { key: 'record', name: 'Record breaker', desc: 'Set a record (RECORDS & STATS)' },
];

export class Achievements {
  constructor() {
    this.got = {};
    try { this.got = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* fresh */ }
  }
  has(key) { return !!this.got[key]; }
  get count() { return ACHIEVEMENTS.filter((a) => this.got[a.key]).length; }
  // returns the achievement if it's new, else null
  unlock(key) {
    if (this.got[key]) return null;
    const a = ACHIEVEMENTS.find((x) => x.key === key);
    if (!a) return null;
    this.got[key] = new Date().toISOString();
    try { localStorage.setItem(KEY, JSON.stringify(this.got)); } catch { /* private mode */ }
    return a;
  }
}

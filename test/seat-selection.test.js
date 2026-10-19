const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
  const listeners = {};
  const classes = new Set();
  return { dataset:{}, attributes:{}, disabled:false, textContent:'',
    addEventListener(type, callback) { listeners[type] = callback; },
    emit(type, event={}) { if (!(type==='click' && this.disabled)) listeners[type]?.(event); },
    classList:{toggle(name,on) {if(on) classes.add(name);else classes.delete(name);},contains(name) {return classes.has(name);}},
    setAttribute(name,value) {this.attributes[name]=value;}
  };
}
function ui() {
  const selectors=[0,1].map(()=>Object.assign(element(),{value:'',options:['','11','12'].map(value=>({value,disabled:false}))}));
  const seats=['11','12','13'].map((id,index)=>{
    const seat=element();seat.dataset={seatId:id,seatNumber:`1${'ABC'[index]}`,occupied:id==='13'?'true':'false',fareCents:String(index===0?28900:86700),seatClass:index===0?'Economy':'Business'};
    seat.state={textContent:''};seat.querySelector=()=>seat.state;return seat;
  });
  const active={value:'0'};const feedback={textContent:''};const controls={hidden:true};const total={textContent:''};const form=element();
  form.querySelectorAll=name=>name==='.passenger-seat'?selectors:seats;form.querySelector=name=>name==='.seat-total'?total:controls;
  const document={querySelector:()=>form,getElementById:name=>name==='active-passenger'?active:feedback};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','public','seat-selection.js'),'utf8'),{document});
  return {selectors,seats,active,feedback,controls,form,total};
}
test('seat map assigns distinct seats, marks selected passengers, and rejects a duplicate click',()=>{
  const {selectors,seats,active,feedback,controls}=ui();
  assert.equal(controls.hidden,false);assert.equal(seats[2].disabled,true);
  seats[0].emit('click');assert.equal(selectors[0].value,'11');assert.equal(active.value,'1');
  assert.equal(seats[0].attributes['aria-pressed'],'true');assert.equal(seats[0].state.textContent,'Passenger 1');
  seats[0].emit('click');assert.equal(selectors[1].value,'');assert.match(feedback.textContent,/another passenger/);
  seats[1].emit('click');assert.equal(selectors[1].value,'12');assert.equal(seats[1].classList.contains('selected'),true);
});
test('native dropdown changes disable duplicate options and free seats when a choice is cleared',()=>{
  const {selectors,seats}=ui();selectors[0].value='11';selectors[0].emit('change');
  assert.equal(selectors[1].options.find(option=>option.value==='11').disabled,true);
  assert.equal(seats[0].classList.contains('selected'),true);
  selectors[0].value='';selectors[0].emit('change');
  assert.equal(selectors[1].options.find(option=>option.value==='11').disabled,false);
  assert.equal(seats[0].attributes['aria-pressed'],'false');assert.equal(seats[0].state.textContent,'Available');
});
test('seat selector prevents a duplicate submission and announces corrective feedback',()=>{
  const {selectors,feedback,form}=ui();selectors.forEach(selector=>{selector.value='11';});let prevented=false;
  form.emit('submit',{preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.match(feedback.textContent,/different seat for each passenger/);
});

test('seat prices update the group total and accessible seat labels',()=>{
  const {seats,total}=ui();seats[0].emit('click');seats[1].emit('click');
  assert.equal(total.textContent,'Group total: $1,156.00');
  assert.match(seats[1].attributes['aria-label'],/Business.*\$867\.00/);
});

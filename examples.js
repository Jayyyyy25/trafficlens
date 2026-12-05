// Fixed regression inputs are separate from the data-driven road catalogue.
const PRACTICE_CASES = [
  {title:'Speed management',question:'Cap the speed on Jalan Imbi at 15 km/h during the weekday evening peak.',spec:{segment:'street:Jalan Imbi',period:'pm',change:'speed',value:15},reason:'The model lowers free-flow speed on sections above the cap. It recalculates routes for the same evening trips.'},
  {title:'Weekend event',question:'Reserve all mapped sections of Jalan Alor exclusively for runners on Saturday midday.',spec:{segment:'street:Jalan Alor',period:'weekend',change:'closure'},reason:'Removing every selected link prevents cars from using it. Trips use alternative routes when available.'},
  {title:'Severe roadworks',question:'Reduce car capacity on Jalan Sultan Ismail by 90% during the weekday morning peak.',spec:{segment:'street:Jalan Sultan Ismail',period:'am',change:'capacity',value:90},reason:'Leaving 10% of capacity makes parts of this corridor slow enough for drivers to use alternatives. Check the increase on Jalan Imbi.'},
  {title:'A bounded section',agent:true,question:'Reduce car capacity by 25% on Jalan Alor between Changkat Bukit Bintang and Jalan Bukit Bintang at weekend midday.',expect:'Resolve eight of the nine mapped Jalan Alor segments. Use 2,400 synthetic trips and leave 75% of directional capacity on the selected sections.',reason:'The two named cross streets bound the edit. Sections outside them keep their baseline capacity.'},
  {title:'Landmark lookup',agent:true,question:'Which mapped roads are near Pavilion Kuala Lumpur?',expect:'Find the mapped mall and name Jalan Raja Chulan, Jalan Conlay and Jalan Bukit Bintang as nearby roads. No traffic assignment runs.',reason:'Distances are measured from the mapped landmark location to road geometry. They are approximate straight-line distances.'},
  {title:'Low-flow bus lane',question:'Reserve one lane of Jalan Mesui for buses in the weekday off-peak hour.',spec:{segment:'street:Jalan Mesui',period:'offpeak',change:'bus'},reason:'The mapped one-way street has two tagged lanes. Fewer than one modelled car per hour uses it in the baseline, so the car-flow and travel-time metrics stay effectively unchanged.'},
  {title:'Two-road event',question:'Fully close both Jalan Imbi and Jalan Sultan Ismail to cars at weekend midday.',spec:{segment:'street:Jalan Imbi',segments:['street:Jalan Imbi','street:Jalan Sultan Ismail'],change:'closure',period:'weekend'},reason:'Both roads close together. Some trips divert onto Jalan Bukit Bintang and some destinations lose car access.'},
  {title:'Light roadworks',question:'Reduce car capacity on Jalan Sultan Ismail by 35% during the weekday morning peak.',spec:{segment:'street:Jalan Sultan Ismail',period:'am',change:'capacity',value:35},reason:'At this demand there is enough spare capacity to keep the same routes. The network gains about 0.63 vehicle-seconds in total, which is below 0.01 vehicle-hours.'},
  {title:'Existing traffic',question:'What is the modelled baseline traffic flow on Jalan Pudu during the weekday morning peak?',spec:{segment:'street:Jalan Pudu',period:'am',change:'baseline'},reason:'The network is unchanged. Compare individual segment volumes along the street, since adding them can count a vehicle repeatedly.'},
  {title:'Clarify the event',question:'Could we use Jalan Alor for a marathon on Saturday midday?',expect:'Ask whether the road will close to cars or lose part of its capacity. No new simulation should run until car access is specified.',reason:'An event name alone does not define the road edit.'},
  {title:'Check a source',question:'Are the car flows measured or generated? Which parts are real?',expect:'Explain the OSM roads, DOSM boundary and synthetic demand. Produce a source answer without changing the map.',reason:'Road geometry and observed traffic counts are different types of data.'}
];
const EXPECTED_RUNS = {"Speed management":{"trips":3200,"links":52,"before":164,"after":85,"unserved":0,"beforeHours":215.6,"afterHours":219.59,"peakBefore":163.65,"peakAfter":85.42,"maxFlowShift":160.99,"timeChangeSeconds":14364.75},"Weekend event":{"trips":2400,"links":9,"before":10,"after":0,"unserved":3.48,"beforeHours":162.1,"afterHours":161.97,"peakBefore":9.68,"peakAfter":0,"maxFlowShift":9.68,"timeChangeSeconds":-489.03},"Severe roadworks":{"trips":3600,"links":100,"before":287,"after":259,"unserved":0,"beforeHours":243.16,"afterHours":243.42,"peakBefore":287.47,"peakAfter":258.95,"maxFlowShift":43.44,"timeChangeSeconds":938.39},"Low-flow bus lane":{"trips":1800,"links":1,"before":0,"after":0,"unserved":0,"beforeHours":121.58,"afterHours":121.58,"peakBefore":0.18,"peakAfter":0.18,"maxFlowShift":0,"timeChangeSeconds":0},"Two-road event":{"trips":2400,"links":152,"before":192,"after":0,"unserved":71.89,"beforeHours":162.1,"afterHours":168.02,"peakBefore":191.65,"peakAfter":0,"maxFlowShift":191.65,"timeChangeSeconds":21285.47},"Light roadworks":{"trips":3600,"links":100,"before":287,"after":287,"unserved":0,"beforeHours":243.16,"afterHours":243.16,"peakBefore":287.47,"peakAfter":287.47,"maxFlowShift":0,"timeChangeSeconds":0.63},"Existing traffic":{"trips":3600,"links":79,"before":245,"after":245,"unserved":0,"beforeHours":243.16,"afterHours":243.16,"peakBefore":245.26,"peakAfter":245.26,"maxFlowShift":0,"timeChangeSeconds":0}};
function renderExamples(container,loadQuestion){
  container.className='practicegrid';
  for(const test of PRACTICE_CASES){
    const card=document.createElement('article');card.className='practicecase';
    const heading=document.createElement('h3');heading.textContent=test.title;card.append(heading);
    function field(label,value){
      const p=document.createElement('p');
      if(label){const b=document.createElement('b');b.textContent=label+' ';p.append(b)}
      p.append(document.createTextNode(value));card.append(p);
    }
    field('',test.question);
    if(test.agent)field('Mode','OpenAI agents');
    const check=EXPECTED_RUNS[test.title];
    if(check){
      const {spec}=test;
      field('Configuration',PERIODS[spec.period][0]+' · '+check.trips.toLocaleString()+' synthetic trips · '+check.links+' target segments.');
      const flow=(rounded,precise)=>rounded===0 && precise>0?precise.toFixed(2):rounded.toLocaleString();
      const before=flow(check.before,check.peakBefore),after=flow(check.after,check.peakAfter);
      if(spec.change==='baseline'){
        field('Expected','The busiest selected segment carries about '+before+' vehicles/h.');
      }else{
        let expected='Busiest selected segment before and after: '+before+' → '+after+' vehicles/h. ';
        if(check.beforeHours!==check.afterHours){
          expected+='Total time: '+check.beforeHours.toFixed(2)+' → '+check.afterHours.toFixed(2)+' vehicle-hours.';
        }else if(check.timeChangeSeconds){
          expected+='Total time changes by '+Math.abs(check.timeChangeSeconds)+' vehicle-seconds across all trips.';
        }else{
          expected+='Total time stays at '+check.beforeHours.toFixed(2)+' vehicle-hours at this precision.';
        }
        if(check.unserved)expected+=' About '+check.unserved+' synthetic trips lose a route. Time totals cover different completed trips.';
        field('Expected',expected);
      }
    }else field('Expected',test.expect||'The solver uses the specified change and demand period.');
    field('Why',test.reason);
    const button=document.createElement('button');button.className='textbtn';button.textContent='Load test question →';
    button.onclick=()=>loadQuestion(test.question);card.append(button);container.append(card);
  }
}

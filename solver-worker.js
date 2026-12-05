'use strict';
importScripts('network.js','model-parameters.js','model.js');
self.onmessage=({data})=>{
  try{self.postMessage({result:simulate(data)})}
  catch(error){self.postMessage({error:error.message})}
};

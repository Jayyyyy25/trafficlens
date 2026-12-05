// Shared model assumptions for the browser and server solver.
const MODEL_PARAMETERS = {
  "periods": {
    "weekend": ["Weekend midday", 2400],
    "weekend_am": ["Weekend morning", 1800],
    "weekend_pm": ["Weekend evening", 2800],
    "am": ["Morning peak", 3600],
    "pm": ["Evening peak", 3200],
    "offpeak": ["Weekday off-peak", 1800],
    "night": ["Night", 1200]
  },
  "classDefaults": {
    "motorway": [80, 1500], "trunk": [60, 1200], "primary": [50, 850],
    "secondary": [50, 850], "tertiary": [40, 650], "service": [20, 500],
    "living_street": [15, 500], "default": [30, 500]
  },
  "bpr": {"alpha": 0.15, "beta": 4},
  "controlDelayObservations": [],
  "rules": {
    "baseline": "The baseline assigns synthetic trips to the existing driving network.",
    "closure": "Cars must avoid the closed segments. Trips that lose their only connected route are counted separately.",
    "capacity": "Reducing capacity makes a busy segment slower. Under light demand the same route can still be quickest.",
    "speed": "The cap slows segments whose modelled speed was above the new limit. Other segments keep their previous speeds.",
    "bus": "Reserving one lane in each eligible direction leaves less capacity for cars. Bus ridership and bus travel time are outside the model."
  },
  "assumptions": {
    "demand": "One modelled hour of synthetic car trips between mapped junctions. Both runs use identical trip demand.",
    "roads": "Street geometry, road class, driving direction and available lane and speed tags come from the bundled OpenStreetMap snapshot.",
    "defaults": "Class defaults give assumed free-flow speed (km/h) and effective capacity (vehicles/hour/lane). Mapped speed limits take precedence as free-flow proxies. Missing lane counts default to one per direction.",
    "congestion": "The standard BPR curve uses alpha 0.15 and beta 4. The coefficients and road-class defaults have no local traffic-count calibration."
  },
  "sources": {
    "roads": "https://www.openstreetmap.org/copyright",
    "bpr": "https://www.fhwa.dot.gov/publications/research/operations/22055/22055.pdf#page=63"
  }
};

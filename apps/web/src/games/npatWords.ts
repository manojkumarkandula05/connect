/**
 * Word lists for Name Place Animal Thing: an answer scores only if it is a real name, place, animal or thing.
 * Kept in the app (no lookups over the network), so every player's device scores a round the same way and
 * nobody's answers leave the chat.
 */

const NAMES = `
Aaron,Abby,Abdul,Abel,Abhay,Abhishek,Abigail,Ada,Adam,Adele,Aditi,Aditya,Adrian,Afsana,Agnes,Ahmed,Aisha,Ajay,Akash,Akbar,Akhil,Alan,Albert,Alex,Alexander,Alexandra,Alfred,Ali,Alice,Alicia,Alina,Alisha,Allen,Alok,Alvin,Amal,Aman,Amanda,Amar,Amber,Amelia,Amir,Amit,Amita,Amrita,Amy,Ana,Anand,Ananya,Anders,Andrea,Andrew,Andy,Angel,Angela,Angelina,Anika,Anil,Anita,Anjali,Ankit,Ankita,Ann,Anna,Anne,Annie,Anthony,Anu,Anupam,Anushka,Anwar,April,Archana,Archie,Ari,Arjun,Arnav,Arnold,Arpita,Arthur,Arun,Aruna,Arvind,Asha,Ashish,Ashley,Ashok,Ashwin,Asif,Atul,Aubrey,Audrey,Austin,Ava,Avery,Avinash,Ayaan,Ayesha,Ayush,Azad,
Babu,Bala,Balaji,Barbara,Barry,Basil,Beatrice,Becky,Bella,Ben,Benjamin,Bernard,Beth,Bethany,Betty,Bharat,Bharath,Bhavana,Bhavya,Bianca,Bill,Billy,Bindu,Blake,Bob,Bobby,Bonnie,Boris,Brad,Bradley,Brandon,Brenda,Brian,Bridget,Brittany,Brooke,Bruce,Bruno,Bryan,Bushra,
Caleb,Calvin,Cameron,Camila,Candice,Carl,Carla,Carlos,Carmen,Carol,Caroline,Carter,Casey,Catherine,Cecilia,Celine,Chaitanya,Chandan,Chandra,Chandni,Charles,Charlie,Charlotte,Chelsea,Cheryl,Chetan,Chirag,Chloe,Chris,Christian,Christina,Christine,Christopher,Cindy,Claire,Clara,Clarence,Clark,Claudia,Clement,Clint,Colin,Connor,Cooper,Craig,Cristina,Crystal,Cynthia,
Daisy,Dale,Damian,Dan,Dana,Daniel,Daniela,Danielle,Danny,Daphne,Darius,Darren,Daryl,Dave,David,Dawn,Dean,Debbie,Deborah,Deepa,Deepak,Deepika,Deepti,Dennis,Derek,Dev,Devi,Devendra,Dhanush,Dhruv,Diana,Diane,Diego,Dilip,Dinesh,Divya,Dolly,Dominic,Donald,Donna,Dora,Doris,Dorothy,Douglas,Durga,Dylan,
Earl,Eddie,Eden,Edgar,Edith,Edmund,Edward,Edwin,Eileen,Ekta,Elaine,Eleanor,Elena,Eli,Elijah,Elizabeth,Ella,Ellen,Elliot,Eloise,Elsa,Emily,Emma,Emmanuel,Eric,Erica,Erin,Ernest,Esha,Esther,Ethan,Eugene,Eva,Evan,Eve,Evelyn,Ezra,
Fahad,Faisal,Faith,Farah,Farhan,Farida,Fatima,Felix,Fernando,Fiona,Florence,Floyd,Frances,Francis,Frank,Franklin,Fred,Freda,Freddie,Frederick,Freya,
Gabriel,Gabriella,Gagan,Ganesh,Gary,Gauri,Gaurav,Gautam,Gavin,Gayatri,Geeta,Gemma,Gene,George,Georgia,Gerald,Geraldine,Gina,Girish,Gita,Glen,Glenn,Gloria,Gopal,Gordon,Govind,Grace,Graham,Grant,Greg,Gregory,Gurpreet,Gwen,
Hailey,Hamid,Hana,Hannah,Hanuman,Hari,Harish,Harold,Harper,Harpreet,Harry,Harsh,Harsha,Harvey,Hasan,Hassan,Hazel,Heather,Hector,Helen,Hema,Hemant,Henry,Herbert,Himanshu,Hina,Hitesh,Holly,Hope,Howard,Hrithik,Hugo,Humza,Hunter,Hussain,
Ian,Ibrahim,Ida,Imran,Indira,Indu,Ingrid,Irene,Iris,Irfan,Isaac,Isabel,Isabella,Isha,Ishaan,Ishita,Isla,Ismail,Ivan,Ivy,
Jack,Jackie,Jackson,Jacob,Jade,Jagdish,Jai,Jake,James,Jamie,Jan,Jane,Janet,Janice,Jasmine,Jason,Jasper,Jaspreet,Jay,Jaya,Jayant,Jean,Jeff,Jeffrey,Jenna,Jennifer,Jenny,Jeremy,Jerry,Jesse,Jessica,Jill,Jim,Jimmy,Joan,Joanna,Joe,Joel,John,Johnny,Jonathan,Jordan,Jose,Joseph,Josh,Joshua,Joy,Joyce,Juan,Judith,Judy,Julia,Julian,Julie,Juliet,June,Justin,Jyoti,
Kabir,Kajal,Kamal,Kamala,Kapil,Karan,Karen,Karina,Karishma,Karl,Kate,Katherine,Kathy,Katie,Kavita,Kavya,Kay,Keerthi,Keith,Kelly,Ken,Kenneth,Kevin,Khalid,Kim,Kimberly,Kiran,Kirti,Kishore,Kristen,Krishna,Kumar,Kunal,Kyle,
Lakshmi,Lalit,Lance,Lara,Larry,Latha,Laura,Lauren,Lawrence,Leah,Lee,Leela,Leena,Leo,Leon,Leonard,Leslie,Liam,Lily,Linda,Lisa,Logan,Lois,Lokesh,Lola,Lorraine,Louis,Louise,Lucas,Lucy,Luke,Luna,Lydia,
Maddie,Madhav,Madhu,Madhuri,Madison,Mahesh,Mahima,Maisie,Malcolm,Mandy,Manish,Manisha,Manju,Manoj,Mansi,Marcus,Margaret,Maria,Mariam,Marie,Marilyn,Mark,Martha,Martin,Mary,Mason,Matthew,Max,Maxwell,Maya,Meena,Meera,Megan,Megha,Mehul,Melissa,Mia,Michael,Michelle,Mike,Mila,Milan,Mildred,Mohamed,Mohammed,Mohan,Mohit,Molly,Mona,Monica,Muhammad,Mukesh,Murali,Muskan,
Nadia,Nagesh,Naina,Nancy,Naomi,Naresh,Natalie,Natasha,Nathan,Naveen,Navya,Neel,Neela,Neha,Nelson,Nick,Nicholas,Nicole,Nidhi,Nikhil,Nikita,Nina,Nisha,Nitin,Noah,Noel,Nora,Norman,Nupur,
Olga,Olive,Oliver,Olivia,Om,Omar,Oscar,Oswald,Otto,Owen,
Paige,Pallavi,Pamela,Pankaj,Paras,Parth,Parvati,Patricia,Patrick,Paul,Paula,Pauline,Pavan,Payal,Pearl,Peggy,Penelope,Penny,Peter,Philip,Phoebe,Piyush,Pooja,Poonam,Prabhu,Pradeep,Prakash,Pranav,Prasad,Prashant,Pratik,Praveen,Preeti,Prem,Priya,Priyanka,Puja,Punit,
Qasim,Queenie,Quentin,Quinn,
Rachel,Radha,Rafael,Rahul,Raj,Raja,Rajat,Rajesh,Rajiv,Rakesh,Ralph,Ram,Ramesh,Rani,Ranjit,Raphael,Rashid,Ravi,Ray,Raymond,Rebecca,Reena,Rekha,Renu,Reza,Rhea,Richa,Richard,Rick,Rishi,Rita,Ritu,Riya,Rob,Robert,Robin,Rocky,Rohan,Rohit,Roja,Roman,Ron,Ronald,Rosa,Rose,Ross,Roy,Ruby,Rudra,Rupa,Russell,Ruth,Ryan,
Sabrina,Sachin,Sadia,Sagar,Sahil,Sai,Saira,Sajid,Salim,Sally,Salman,Sam,Samantha,Sameer,Samuel,Sana,Sandeep,Sandra,Sandy,Sangeeta,Sanjay,Santosh,Sara,Sarah,Sarita,Satish,Saurabh,Savita,Scott,Sean,Sebastian,Seema,Shalini,Shankar,Sharon,Shashi,Sheela,Sheila,Shilpa,Shiv,Shiva,Shreya,Shruti,Shweta,Siddharth,Simon,Simran,Sita,Smita,Sneha,Sofia,Sonia,Sophia,Sophie,Sravan,Sri,Sridevi,Stacy,Stanley,Stella,Stephanie,Stephen,Steve,Steven,Subhash,Sudha,Sudhir,Suhana,Sujata,Sumit,Sunil,Sunita,Suraj,Suresh,Surya,Susan,Sushma,Swati,Sylvia,
Tamara,Tanvi,Tanya,Tara,Tarun,Ted,Teja,Teresa,Terry,Thomas,Tiffany,Tim,Timothy,Tina,Tobias,Todd,Tom,Tommy,Tony,Tracy,Trevor,Tripti,Tristan,Troy,Tushar,Tyler,
Uday,Uma,Umar,Umesh,Urmila,Usha,Uzma,
Valerie,Vanessa,Varun,Vasant,Venkat,Venu,Vera,Veronica,Vicky,Victor,Victoria,Vidya,Vijay,Vikas,Vikram,Vimal,Vinay,Vincent,Vinod,Violet,Vipin,Virat,Vishal,Vishnu,Vivek,Vivian,
Wade,Walter,Wanda,Warren,Wasim,Wayne,Wendy,Wesley,Will,William,Willow,Wilson,Winston,Wyatt,
Xavier,Yamini,Yash,Yasmin,Yogesh,Yolanda,Yusuf,Yuvraj,
Zach,Zachary,Zainab,Zara,Zoe,Zoya,Zubair`;

const PLACES = `
Afghanistan,Albania,Algeria,Andorra,Angola,Argentina,Armenia,Australia,Austria,Azerbaijan,Bahamas,Bahrain,Bangladesh,Barbados,Belarus,Belgium,Belize,Benin,Bhutan,Bolivia,Bosnia,Botswana,Brazil,Brunei,Bulgaria,Burkina Faso,Burundi,Cambodia,Cameroon,Canada,Chad,Chile,China,Colombia,Comoros,Congo,Costa Rica,Croatia,Cuba,Cyprus,Czechia,Czech Republic,Denmark,Djibouti,Dominica,Dominican Republic,Ecuador,Egypt,El Salvador,England,Eritrea,Estonia,Eswatini,Ethiopia,Fiji,Finland,France,Gabon,Gambia,Georgia,Germany,Ghana,Greece,Grenada,Guatemala,Guinea,Guyana,Haiti,Honduras,Hungary,Iceland,India,Indonesia,Iran,Iraq,Ireland,Israel,Italy,Ivory Coast,Jamaica,Japan,Jordan,Kazakhstan,Kenya,Kiribati,Kosovo,Kuwait,Kyrgyzstan,Laos,Latvia,Lebanon,Lesotho,Liberia,Libya,Liechtenstein,Lithuania,Luxembourg,Madagascar,Malawi,Malaysia,Maldives,Mali,Malta,Mauritania,Mauritius,Mexico,Moldova,Monaco,Mongolia,Montenegro,Morocco,Mozambique,Myanmar,Burma,Namibia,Nauru,Nepal,Netherlands,Holland,New Zealand,Nicaragua,Niger,Nigeria,North Korea,Norway,Oman,Pakistan,Palau,Palestine,Panama,Papua New Guinea,Paraguay,Peru,Philippines,Poland,Portugal,Qatar,Romania,Russia,Rwanda,Samoa,San Marino,Saudi Arabia,Scotland,Senegal,Serbia,Seychelles,Sierra Leone,Singapore,Slovakia,Slovenia,Somalia,South Africa,South Korea,Korea,South Sudan,Spain,Sri Lanka,Sudan,Suriname,Sweden,Switzerland,Syria,Taiwan,Tajikistan,Tanzania,Thailand,Togo,Tonga,Trinidad,Tobago,Tunisia,Turkey,Turkmenistan,Tuvalu,Uganda,Ukraine,United Arab Emirates,UAE,United Kingdom,UK,Britain,Great Britain,United States,USA,America,Uruguay,Uzbekistan,Vanuatu,Vatican,Venezuela,Vietnam,Wales,Yemen,Zambia,Zimbabwe,
Africa,Antarctica,Asia,Europe,Oceania,Arctic,North America,South America,Sahara,Himalayas,Himalaya,Siberia,Scandinavia,Caribbean,Middle East,Alaska,Hawaii,Greenland,Tibet,Kashmir,Bengal,Sindh,Patagonia,Amazon,Everest,Bali,Java,Sumatra,Borneo,Sicily,Sardinia,Crete,Corsica,Tasmania,Hokkaido,Andaman,Nicobar,Lakshadweep,Gobi,Kalahari,Thar,Pacific,Atlantic,Indian Ocean,Arabian Sea,Bay of Bengal,Mediterranean,Caspian,Baltic,Red Sea,Dead Sea,Niagara,Kilimanjaro,Alps,Andes,Rockies,Kanchenjunga,Nanda Devi,Vindhya,Western Ghats,Eastern Ghats,Aravalli,Deccan,Sundarbans,Kaziranga,Kutch,Rann of Kutch,Saurashtra,Ganga,Ganges,Yamuna,Godavari,Krishna,Kaveri,Cauvery,Narmada,Brahmaputra,Indus,Nile,Thames,Danube,Rhine,Mississippi,Volga,Yangtze,Mekong,
Andhra Pradesh,Arunachal Pradesh,Assam,Bihar,Chhattisgarh,Goa,Gujarat,Haryana,Himachal Pradesh,Jharkhand,Karnataka,Kerala,Madhya Pradesh,Maharashtra,Manipur,Meghalaya,Mizoram,Nagaland,Odisha,Orissa,Punjab,Rajasthan,Sikkim,Tamil Nadu,Telangana,Tripura,Uttar Pradesh,Uttarakhand,West Bengal,Delhi,Ladakh,Puducherry,Pondicherry,Chandigarh,Jammu,
Agra,Ahmedabad,Ajmer,Akola,Aligarh,Allahabad,Prayagraj,Alappuzha,Alleppey,Amaravati,Amravati,Amritsar,Anand,Anantapur,Asansol,Aurangabad,Ayodhya,Bangalore,Bengaluru,Bareilly,Belgaum,Belagavi,Bellary,Bhagalpur,Bhadrachalam,Bhilai,Bhimavaram,Bhopal,Bhubaneswar,Bhuj,Bikaner,Bilaspur,Bokaro,Calicut,Kozhikode,Chennai,Madras,Coimbatore,Coorg,Cuttack,Darjeeling,Daman,Dehradun,Dhanbad,Dharwad,Diu,Durgapur,Eluru,Erode,Faridabad,Gandhinagar,Gangtok,Gaya,Ghaziabad,Gorakhpur,Gulbarga,Guntur,Gurgaon,Gurugram,Guwahati,Gwalior,Hampi,Haridwar,Hisar,Hosur,Howrah,Hubli,Hyderabad,Imphal,Indore,Itanagar,Jabalpur,Jaipur,Jaisalmer,Jalandhar,Jalgaon,Jamnagar,Jamshedpur,Jhansi,Jodhpur,Kadapa,Kakinada,Kanpur,Kanyakumari,Kargil,Karimnagar,Karnal,Khajuraho,Khammam,Kochi,Cochin,Kodaikanal,Kohima,Kolhapur,Kolkata,Calcutta,Kollam,Konark,Kota,Kothagudem,Kottayam,Kurnool,Leh,Lonavala,Lucknow,Ludhiana,Machilipatnam,Madurai,Mahabaleshwar,Mahbubnagar,Malappuram,Manali,Mancherial,Mangalore,Mathura,Medak,Meerut,Moradabad,Mount Abu,Mumbai,Bombay,Munnar,Mussoorie,Mysore,Mysuru,Nagpur,Nainital,Nalgonda,Nanded,Nashik,Nellore,Nizamabad,Noida,Ongole,Ooty,Panaji,Panipat,Patiala,Patna,Pune,Puri,Pushkar,Raipur,Rajahmundry,Rajkot,Ramagundam,Ranchi,Rishikesh,Rourkela,Sabarimala,Saharanpur,Salem,Sangareddy,Sangli,Secunderabad,Shillong,Shimla,Shirdi,Siddipet,Siliguri,Solapur,Spiti,Srikakulam,Srinagar,Surat,Suryapet,Tenali,Thane,Thanjavur,Thiruvananthapuram,Trivandrum,Thrissur,Tiruchirappalli,Trichy,Tirumala,Tirunelveli,Tirupati,Tiruppur,Udaipur,Ujjain,Vadodara,Baroda,Varanasi,Vellore,Vijayawada,Visakhapatnam,Vizag,Vizianagaram,Vrindavan,Warangal,Adilabad,
Abu Dhabi,Accra,Addis Ababa,Adelaide,Algiers,Amman,Amsterdam,Ankara,Athens,Atlanta,Auckland,Austin,Baghdad,Baku,Baltimore,Bangkok,Barcelona,Beijing,Beirut,Belfast,Belgrade,Berlin,Bern,Birmingham,Bogota,Boston,Brasilia,Bratislava,Brisbane,Bristol,Brussels,Bucharest,Budapest,Buenos Aires,Busan,Cairo,Calgary,Canberra,Cape Town,Caracas,Cardiff,Casablanca,Cebu,Chiang Mai,Chicago,Chittagong,Colombo,Copenhagen,Dallas,Damascus,Dar es Salaam,Denver,Detroit,Dhaka,Doha,Dubai,Dublin,Durban,Edinburgh,Faisalabad,Florence,Frankfurt,Galle,Geneva,Glasgow,Hamburg,Hanoi,Havana,Helsinki,Ho Chi Minh City,Hong Kong,Honolulu,Houston,Islamabad,Istanbul,Jaffna,Jakarta,Jeddah,Jerusalem,Johannesburg,Kabul,Kandy,Karachi,Kathmandu,Khartoum,Kiev,Kyiv,Kingston,Kuala Lumpur,Kyoto,Lagos,Lahore,Las Vegas,Leeds,Lima,Lisbon,Liverpool,London,Los Angeles,Lyon,Macau,Madrid,Malacca,Manchester,Mandalay,Manila,Marseille,Mecca,Medina,Melbourne,Mexico City,Miami,Milan,Minsk,Montreal,Moscow,Multan,Munich,Muscat,Nairobi,Naples,New Delhi,New York,Nice,Osaka,Oslo,Ottawa,Oxford,Paris,Pattaya,Penang,Perth,Peshawar,Philadelphia,Phoenix,Phuket,Pokhara,Prague,Pyongyang,Quebec,Quetta,Quito,Rabat,Rawalpindi,Reykjavik,Riga,Rio de Janeiro,Rio,Riyadh,Rome,Rotterdam,San Diego,San Francisco,Santiago,Sao Paulo,Sapporo,Seattle,Seoul,Shanghai,Sharjah,Shenzhen,Stockholm,Sydney,Sylhet,Taipei,Tashkent,Tehran,Tel Aviv,Thimphu,Tokyo,Toronto,Tripoli,Tunis,Turin,Vancouver,Venice,Vienna,Vilnius,Warsaw,Washington,Wellington,Winnipeg,Wuhan,Yangon,Yokohama,Zagreb,Zurich,
Alabama,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,Florida,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,West Virginia,Wisconsin,Wyoming,Ontario,Alberta,British Columbia,Queensland,Victoria,Bavaria,Tuscany,Catalonia,Andalusia,Normandy,Provence,Yorkshire,Cornwall,Kent,Essex,Sussex,Devon,Hollywood,Manhattan,Brooklyn,Silicon Valley`;

const ANIMALS = `
aardvark,albatross,alligator,alpaca,anaconda,anchovy,ant,anteater,antelope,ape,armadillo,ass,axolotl,baboon,badger,bandicoot,barracuda,bat,bear,beagle,beaver,bee,beetle,beluga,bison,blackbird,blackbuck,bluebird,blue whale,boar,bobcat,budgie,buffalo,bulbul,bull,bulldog,bullfrog,bumblebee,bunny,butterfly,buzzard,calf,camel,canary,capybara,caracal,cardinal,caribou,carp,cat,caterpillar,catfish,catla,centipede,chameleon,cheetah,chick,chicken,chihuahua,chimpanzee,chimp,chinchilla,chipmunk,chital,cicada,clam,clownfish,cobra,cockatoo,cockroach,cod,colt,condor,coral,cormorant,cougar,cow,coyote,crab,crane,crayfish,cricket,crocodile,crow,cub,cuckoo,cuttlefish,dachshund,dalmatian,deer,dingo,dinosaur,doberman,dodo,dog,dolphin,donkey,dormouse,dove,dragonfly,duck,duckling,dugong,eagle,earthworm,eel,egret,eland,elephant,elk,emu,falcon,fawn,fennec,ferret,finch,firefly,fish,flamingo,flea,fly,foal,fox,frog,gannet,gaur,gazelle,gecko,gerbil,gharial,gibbon,giraffe,gnat,gnu,goat,goby,goldfinch,goldfish,goose,gopher,gorilla,gosling,grasshopper,greyhound,grizzly,grouse,guanaco,guinea pig,gull,guppy,haddock,halibut,hammerhead,hamster,hare,harrier,hawk,hedgehog,heifer,hen,hermit crab,heron,herring,hilsa,hippopotamus,hippo,honeybee,hornbill,hornet,horse,horsefly,hummingbird,husky,hyena,ibex,ibis,iguana,impala,jackal,jackdaw,jaguar,jay,jellyfish,jerboa,kangaroo,katydid,kingfisher,king cobra,kinkajou,kite,kitten,kiwi,koala,koel,koi,komodo dragon,kookaburra,krill,labrador,ladybird,ladybug,lamb,langur,lark,leech,lemming,lemur,leopard,lion,lionfish,lizard,llama,lobster,locust,loris,louse,lovebird,lynx,macaw,mackerel,magpie,mahseer,mallard,mammoth,manatee,mandrill,manta ray,mantis,mare,marlin,marmot,marten,mayfly,meerkat,mink,minnow,mockingbird,mole,mongoose,monkey,moose,moray,mosquito,moth,mouse,mule,mussel,myna,mynah,narwhal,nautilus,newt,nightingale,nilgai,ocelot,octopus,okapi,opossum,orangutan,orca,oriole,oryx,osprey,ostrich,otter,owl,ox,oyster,panda,pangolin,panther,parakeet,parrot,parrotfish,partridge,peacock,peafowl,pelican,penguin,perch,peregrine,persian cat,pheasant,pig,piglet,pigeon,pike,piranha,platypus,plover,polar bear,pomfret,pony,poodle,porcupine,porpoise,possum,prawn,pufferfish,puffin,pug,puma,pup,puppy,python,quail,quokka,quetzal,rabbit,raccoon,ram,rat,rattlesnake,raven,red panda,reindeer,retriever,rhinoceros,rhino,roadrunner,robin,rohu,rooster,rottweiler,sable,sailfish,salamander,salmon,sambar,sandpiper,sardine,scallop,scorpion,seagull,seahorse,seal,serval,shark,sheep,shrew,shrimp,silkworm,skunk,skylark,sloth,slug,snail,snake,snow leopard,sole,spaniel,sparrow,spider,sponge,squid,squirrel,stag,stallion,starfish,starling,stingray,stoat,stork,sunbird,swallow,swan,swordfish,tadpole,tamarin,tapir,tarantula,tarsier,termite,tern,terrier,thrush,tiger,toad,tortoise,toucan,trout,tuna,turkey,turtle,urchin,velociraptor,viper,vole,vulture,wagtail,wallaby,walrus,warbler,warthog,wasp,waterbuck,weasel,weevil,whale,whippet,wildcat,wildebeest,wolf,wolverine,wombat,woodpecker,worm,wren,yak,zebra,zebu`;

const THINGS = `
abacus,accordion,acorn,adapter,aeroplane,airplane,album,alarm,almirah,amplifier,anchor,antenna,anvil,apple,apron,aquarium,armchair,arrow,ashtray,atlas,avocado,axe,axle,auto rickshaw,
backpack,badge,bag,bagel,ball,balloon,bamboo,banana,bandage,bangle,banjo,banner,barrel,basket,bat,bathtub,battery,bead,beaker,bean,bed,bedsheet,bell,belt,bench,bicycle,bike,binoculars,biryani,biscuit,blanket,blazer,blender,blade,blouse,board,boat,bolt,bone,book,bookmark,boot,bottle,bowl,box,bracelet,brake,bread,brick,bridge,briefcase,brinjal,broom,brush,bucket,buckle,bulb,bun,burger,bus,butter,button,
cabinet,cable,cactus,cake,calculator,calendar,camera,can,candle,candy,cane,cannon,canoe,canvas,cap,capsicum,car,card,cardigan,carpet,carrot,cart,carton,cashew,castle,cauliflower,chain,chair,chalk,chandelier,chapati,charger,cheese,cherry,chess,chest,chimney,chips,chisel,chocolate,chopsticks,clarinet,clip,clipboard,clock,cloth,coat,coconut,coffee,coin,collar,comb,compass,computer,cone,cooker,cookie,cord,cork,corkscrew,corn,cot,couch,cradle,crayon,cream,crown,crutch,cucumber,cup,cupboard,curtain,cushion,cymbal,
dagger,dal,dart,dashboard,date,desk,diamond,diary,dice,dictionary,diaper,dish,dishwasher,disk,diya,doll,dome,domino,donut,doughnut,door,doorbell,dosa,drawer,dress,drill,drum,duster,dustbin,dupatta,
earphones,earphone,earring,easel,egg,elastic,elevator,engine,envelope,eraser,escalator,eyeliner,
fabric,fan,faucet,feather,fence,fiddle,fig,file,film,flag,flashlight,flask,flower,flute,folder,fork,fountain,frame,fridge,frock,frying pan,funnel,furnace,fuse,
gadget,garlic,gate,gear,gem,gift,ginger,glass,glasses,globe,glove,glue,goggles,gong,gown,grapes,grater,grill,guava,guitar,gun,
hairband,hairbrush,hairpin,halwa,hammer,hammock,handbag,handkerchief,hanger,harmonica,harmonium,harp,hat,headphones,heater,helicopter,helmet,highlighter,hinge,honey,hook,hoop,horn,hose,hourglass,house,
ice,ice cream,icecream,idli,igloo,incense,ink,inkpot,iron,ipad,iphone,
jacket,jalebi,jam,jar,jasmine,javelin,jeans,jeep,jelly,jersey,jet,jewel,jigsaw,jug,juice,jumper,
kaleidoscope,kayak,kerchief,ketchup,kettle,key,keyboard,keychain,kheer,kiosk,kite,knife,knob,kurta,
label,ladder,ladle,laddu,lamp,lantern,laptop,lassi,lasso,latch,lawnmower,leaf,leash,lemon,lens,letter,lid,light,lily,lime,lipstick,lock,locket,lollipop,lorry,lotion,lotus,lunchbox,
machine,magazine,magnet,magnifying glass,mallet,mango,map,marble,marker,mask,mat,match,matchbox,mattress,medal,medicine,mic,microphone,microscope,microwave,milk,mirror,mixer,mobile,modem,money,monitor,mop,motorcycle,mouse,mousetrap,muffin,mug,mushroom,
naan,nail,nailcutter,napkin,necklace,needle,net,newspaper,nib,noodles,notebook,nozzle,nut,
oar,oboe,oil,ointment,okra,olive,omelette,onion,orange,organ,ornament,oven,overcoat,
paddle,padlock,pail,paint,paintbrush,pan,pancake,paneer,pants,papaya,paper,paperclip,parachute,paratha,parcel,pasta,pea,peach,peanut,pear,pen,pencil,pendant,pendulum,pepper,perfume,phone,photo,piano,pickaxe,pickle,picture,pillow,pin,pineapple,pipe,pistol,pizza,plank,plate,pliers,plug,plum,pocket,poha,pole,popcorn,pot,potato,pouch,printer,projector,pudding,pump,pumpkin,puppet,purse,puzzle,pyjamas,
quill,quilt,
racket,radio,radish,raft,rail,raincoat,raisin,rake,razor,receipt,record,refrigerator,remote,ribbon,rice,rickshaw,ring,robe,robot,rock,rocket,rod,roof,rope,rose,roti,router,rubber,ruby,rug,ruler,
sack,saddle,safe,sail,salt,samosa,sandal,sandpaper,sandwich,sari,saree,satchel,sauce,saucer,saw,saxophone,scale,scarf,scissors,scooter,screen,screw,screwdriver,sculpture,seat,sewing machine,shampoo,shawl,sheet,shelf,shield,ship,shirt,shoe,shorts,shovel,shower,sink,skateboard,skates,ski,skirt,slipper,soap,sock,sofa,soup,spade,spanner,speaker,spear,spectacles,spinach,sponge,spoon,spring,stamp,stapler,statue,stethoscope,stick,stone,stool,stove,straw,strawberry,stroller,submarine,sugar,suitcase,sunflower,sunglasses,sweater,swing,sword,syringe,
table,tablecloth,tablet,tambourine,tank,tap,tape,taxi,tea,teapot,telephone,telescope,television,tv,tent,thermometer,thermos,thread,throne,ticket,tie,tiffin,tiles,tire,toast,toaster,toffee,toilet,tomato,tongs,toothbrush,toothpaste,torch,towel,toy,tractor,train,tram,tray,tree,tricycle,tripod,trolley,trophy,trousers,truck,trumpet,trunk,tshirt,t-shirt,tube,tulip,tumbler,typewriter,tyre,
ukulele,umbrella,uniform,upma,utensil,
vacuum cleaner,vada,van,vase,vest,violin,
waffle,wagon,wallet,walnut,wand,wardrobe,washing machine,watch,water bottle,watermelon,wheel,wheelbarrow,whistle,wig,window,wire,wok,wood,wrench,wristwatch,
xylophone,yacht,yarn,yoyo,yo-yo,zip,zipper`;

/** Lower case, no accents, letters only: "São Paulo" and "sao-paulo" are the same answer. */
export const squash = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, '')
    .replace(/[^a-z]/g, '');

const lists = [NAMES, PLACES, ANIMALS, THINGS].map((raw) =>
  raw
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean),
);
const sets = lists.map((l) => new Set(l.map(squash)));

/** Simple plurals: "cats", "foxes", "puppies", "knives". */
function singulars(w: string) {
  const out = [w];
  if (w.endsWith('ies')) out.push(`${w.slice(0, -3)}y`);
  if (w.endsWith('ves')) out.push(`${w.slice(0, -3)}f`, `${w.slice(0, -3)}fe`);
  if (w.endsWith('es')) out.push(w.slice(0, -2));
  if (w.endsWith('s')) out.push(w.slice(0, -1));
  return out;
}

/** Is this a real answer for the category (0 Name, 1 Place, 2 Animal, 3 Thing)? */
export function isReal(cat: number, answer: string) {
  const set = sets[cat];
  if (!set) return false;
  const w = squash(answer);
  if (!w) return false;
  if (cat === 0) {
    // A full name counts by its first name ("Ravi Kumar").
    const first = squash(answer.trim().split(/\s+/)[0] ?? '');
    return set.has(w) || set.has(first);
  }
  if (cat === 1) return set.has(w);
  return singulars(w).some((x) => set.has(x));
}

/** Real answers for a letter: what a computer player can pick from. */
export function answersFor(cat: number, letter: string) {
  const l = letter.toLowerCase();
  return (lists[cat] ?? []).filter((w) => squash(w)[0] === l);
}

/** Word Chain: which list a word is in (0–3), or -1 if it isn't a real name, place, animal or thing. */
export function realCategory(answer: string) {
  for (let c = 0; c < 4; c++) if (isReal(c, answer)) return c;
  return -1;
}
/** Every real word starting with a letter, across all four lists. */
export function wordsStarting(letter: string) {
  return [0, 1, 2, 3].flatMap((c) => answersFor(c, letter));
}

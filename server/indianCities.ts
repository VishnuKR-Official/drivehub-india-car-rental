import type { CityHub } from '../src/shared/types.ts';

interface CitySeedInput {
  slug: string;
  name: string;
  state: string;
  stateCode: string;
  regionTag?: string;
  pickupInfo: string;
  popular?: boolean;
}

const CITY_CATALOGUE: CitySeedInput[] = [
  // Kerala
  { slug: 'thiruvananthapuram', name: 'Thiruvananthapuram', state: 'Kerala', stateCode: 'KL', pickupInfo: 'TRV Airport Terminal & Kazhakootam Hub', popular: false },
  { slug: 'kochi', name: 'Kochi', state: 'Kerala', stateCode: 'KL', pickupInfo: 'COK Airport Terminal 3 & Edappally Hub', popular: true },
  { slug: 'kozhikode', name: 'Kozhikode', state: 'Kerala', stateCode: 'KL', pickupInfo: 'CCJ Airport & Mavoor Road Hub' },
  { slug: 'thrissur', name: 'Thrissur', state: 'Kerala', stateCode: 'KL', pickupInfo: 'Swaraj Round & Punkunnam Station Hub' },
  { slug: 'kollam', name: 'Kollam', state: 'Kerala', stateCode: 'KL', pickupInfo: 'Chinnakada & Railway Station Hub' },
  { slug: 'alappuzha', name: 'Alappuzha', state: 'Kerala', stateCode: 'KL', pickupInfo: 'Mullakkal & Finishing Point Hub' },
  { slug: 'kottayam', name: 'Kottayam', state: 'Kerala', stateCode: 'KL', pickupInfo: 'Baker Junction & Collectorate Hub' },
  { slug: 'palakkad', name: 'Palakkad', state: 'Kerala', stateCode: 'KL', pickupInfo: 'Stadium Bypass & Olavakkode Hub' },
  { slug: 'kannur', name: 'Kannur', state: 'Kerala', stateCode: 'KL', pickupInfo: 'CNN Airport & Thavakkara Hub' },
  { slug: 'malappuram', name: 'Malappuram', state: 'Kerala', stateCode: 'KL', pickupInfo: 'Down Hill & Kottakkal Junction Hub' },

  // Karnataka
  { slug: 'bengaluru', name: 'Bengaluru', state: 'Karnataka', stateCode: 'KA', pickupInfo: 'BLR Kempegowda Airport & Indiranagar Hub', popular: true },
  { slug: 'mysuru', name: 'Mysuru', state: 'Karnataka', stateCode: 'KA', pickupInfo: 'KR Circle & Vijaynagar Hub' },
  { slug: 'mangaluru', name: 'Mangaluru', state: 'Karnataka', stateCode: 'KA', pickupInfo: 'IXE Airport & Hampankatta Hub' },
  { slug: 'hubballi-dharwad', name: 'Hubballi-Dharwad', state: 'Karnataka', stateCode: 'KA', pickupInfo: 'HBX Airport & Vidyanagar Hub' },
  { slug: 'belagavi', name: 'Belagavi', state: 'Karnataka', stateCode: 'KA', pickupInfo: 'IXG Airport & Tilakwadi Hub' },
  { slug: 'udupi', name: 'Udupi', state: 'Karnataka', stateCode: 'KA', pickupInfo: 'Manipal Tiger Circle & Service Bus Stand' },

  // Tamil Nadu
  { slug: 'chennai', name: 'Chennai', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'MAA Airport Terminal 1 & Guindy Hub', popular: true },
  { slug: 'coimbatore', name: 'Coimbatore', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'CJB Airport & Peelamedu Hub' },
  { slug: 'madurai', name: 'Madurai', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'IXM Airport & KK Nagar Hub' },
  { slug: 'tiruchirappalli', name: 'Tiruchirappalli', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'TRZ Airport & Thillai Nagar Hub' },
  { slug: 'salem', name: 'Salem', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'New Bus Stand & Fairlands Hub' },
  { slug: 'tirunelveli', name: 'Tirunelveli', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'Vannarpettai & Palayamkottai Hub' },
  { slug: 'erode', name: 'Erode', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'Perundurai Road & Brough Road Hub' },
  { slug: 'vellore', name: 'Vellore', state: 'Tamil Nadu', stateCode: 'TN', pickupInfo: 'Katpadi Junction & Gandhinagar Hub' },

  // Maharashtra
  { slug: 'mumbai', name: 'Mumbai', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'BOM T2 Airport, BKC & Andheri West Hub', popular: true },
  { slug: 'pune', name: 'Pune', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'PNQ Airport & Koregaon Park Hub', popular: true },
  { slug: 'nagpur', name: 'Nagpur', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'NAG Airport & Dharampeth Hub' },
  { slug: 'nashik', name: 'Nashik', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'College Road & Mumbai Naka Hub' },
  { slug: 'thane', name: 'Thane', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'Ghodbunder Road & Majiwada Hub' },
  { slug: 'navi-mumbai', name: 'Navi Mumbai', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'Vashi Sector 17 & Belapur CBD Hub' },
  { slug: 'chhatrapati-sambhajinagar', name: 'Chhatrapati Sambhajinagar (Aurangabad)', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'IXU Airport & CIDCO Hub' },
  { slug: 'kolhapur', name: 'Kolhapur', state: 'Maharashtra', stateCode: 'MH', pickupInfo: 'Rajarampuri & Tarabai Park Hub' },

  // Delhi (canonical NCR records — Gurugram, Faridabad, Noida, Ghaziabad stored once under their administrative state with regionTag: 'Delhi NCR')
  { slug: 'new-delhi', name: 'New Delhi', state: 'Delhi', stateCode: 'DL', regionTag: 'Delhi NCR', pickupInfo: 'DEL IGI Airport T3 & Connaught Place Hub', popular: true },

  // Telangana
  { slug: 'hyderabad', name: 'Hyderabad', state: 'Telangana', stateCode: 'TS', pickupInfo: 'HYD RGIA Airport & HITEC City Hub', popular: true },
  { slug: 'warangal', name: 'Warangal', state: 'Telangana', stateCode: 'TS', pickupInfo: 'Hanamkonda & Kazipet Junction Hub' },

  // Andhra Pradesh
  { slug: 'visakhapatnam', name: 'Visakhapatnam', state: 'Andhra Pradesh', stateCode: 'AP', pickupInfo: 'VTZ Airport & Dwaraka Nagar Hub' },
  { slug: 'vijayawada', name: 'Vijayawada', state: 'Andhra Pradesh', stateCode: 'AP', pickupInfo: 'VGA Airport & Benz Circle Hub' },
  { slug: 'guntur', name: 'Guntur', state: 'Andhra Pradesh', stateCode: 'AP', pickupInfo: 'Lakshmipuram & Brodipet Hub' },
  { slug: 'tirupati', name: 'Tirupati', state: 'Andhra Pradesh', stateCode: 'AP', pickupInfo: 'TIR Airport & Alipiri Hub' },
  { slug: 'nellore', name: 'Nellore', state: 'Andhra Pradesh', stateCode: 'AP', pickupInfo: 'Trunk Road & Magunta Layout Hub' },

  // West Bengal
  { slug: 'kolkata', name: 'Kolkata', state: 'West Bengal', stateCode: 'WB', pickupInfo: 'CCU Airport & Park Street Hub', popular: true },
  { slug: 'siliguri', name: 'Siliguri', state: 'West Bengal', stateCode: 'WB', pickupInfo: 'IXB Bagdogra Airport & Sevoke Road Hub' },
  { slug: 'durgapur', name: 'Durgapur', state: 'West Bengal', stateCode: 'WB', pickupInfo: 'City Centre & Muchipara Hub' },

  // Gujarat
  { slug: 'ahmedabad', name: 'Ahmedabad', state: 'Gujarat', stateCode: 'GJ', pickupInfo: 'AMD Airport & SG Highway Hub', popular: true },
  { slug: 'surat', name: 'Surat', state: 'Gujarat', stateCode: 'GJ', pickupInfo: 'STV Airport & Vesu Hub' },
  { slug: 'vadodara', name: 'Vadodara', state: 'Gujarat', stateCode: 'GJ', pickupInfo: 'BDQ Airport & Alkapuri Hub' },
  { slug: 'rajkot', name: 'Rajkot', state: 'Gujarat', stateCode: 'GJ', pickupInfo: 'HSR Airport & Kalawad Road Hub' },
  { slug: 'gandhinagar', name: 'Gandhinagar', state: 'Gujarat', stateCode: 'GJ', pickupInfo: 'GIFT City & Sector 21 Hub' },

  // Rajasthan
  { slug: 'jaipur', name: 'Jaipur', state: 'Rajasthan', stateCode: 'RJ', pickupInfo: 'JAI Airport & Malviya Nagar Hub', popular: true },
  { slug: 'udaipur', name: 'Udaipur', state: 'Rajasthan', stateCode: 'RJ', pickupInfo: 'UDR Airport & Fateh Sagar Hub' },
  { slug: 'jodhpur', name: 'Jodhpur', state: 'Rajasthan', stateCode: 'RJ', pickupInfo: 'JDH Airport & Sardarpura Hub' },
  { slug: 'kota', name: 'Kota', state: 'Rajasthan', stateCode: 'RJ', pickupInfo: 'Talwandi & Aerodrome Circle Hub' },
  { slug: 'ajmer', name: 'Ajmer', state: 'Rajasthan', stateCode: 'RJ', pickupInfo: 'Vaishali Nagar & Station Road Hub' },

  // Uttar Pradesh (includes Noida & Ghaziabad canonically once, tagged Delhi NCR)
  { slug: 'lucknow', name: 'Lucknow', state: 'Uttar Pradesh', stateCode: 'UP', pickupInfo: 'LKO Airport & Gomti Nagar Hub' },
  { slug: 'varanasi', name: 'Varanasi', state: 'Uttar Pradesh', stateCode: 'UP', pickupInfo: 'VNS Airport & Sigra Hub' },
  { slug: 'kanpur', name: 'Kanpur', state: 'Uttar Pradesh', stateCode: 'UP', pickupInfo: 'KNU Airport & Civil Lines Hub' },
  { slug: 'agra', name: 'Agra', state: 'Uttar Pradesh', stateCode: 'UP', pickupInfo: 'AGR Airport & Taj Nagri Hub' },
  { slug: 'prayagraj', name: 'Prayagraj', state: 'Uttar Pradesh', stateCode: 'UP', pickupInfo: 'IXD Airport & Civil Lines Hub' },
  { slug: 'noida', name: 'Noida', state: 'Uttar Pradesh', stateCode: 'UP', regionTag: 'Delhi NCR', pickupInfo: 'Sector 18 & Botanical Garden Hub' },
  { slug: 'ghaziabad', name: 'Ghaziabad', state: 'Uttar Pradesh', stateCode: 'UP', regionTag: 'Delhi NCR', pickupInfo: 'Indirapuram & Vaishali Hub' },

  // Madhya Pradesh
  { slug: 'indore', name: 'Indore', state: 'Madhya Pradesh', stateCode: 'MP', pickupInfo: 'IDR Airport & Vijay Nagar Hub' },
  { slug: 'bhopal', name: 'Bhopal', state: 'Madhya Pradesh', stateCode: 'MP', pickupInfo: 'BHO Airport & MP Nagar Hub' },
  { slug: 'gwalior', name: 'Gwalior', state: 'Madhya Pradesh', stateCode: 'MP', pickupInfo: 'GWL Airport & City Centre Hub' },
  { slug: 'jabalpur', name: 'Jabalpur', state: 'Madhya Pradesh', stateCode: 'MP', pickupInfo: 'JLR Airport & Wright Town Hub' },

  // Odisha
  { slug: 'bhubaneswar', name: 'Bhubaneswar', state: 'Odisha', stateCode: 'OD', pickupInfo: 'BBI Airport & Patia Hub' },
  { slug: 'cuttack', name: 'Cuttack', state: 'Odisha', stateCode: 'OD', pickupInfo: 'Badambadi & Link Road Hub' },
  { slug: 'puri', name: 'Puri', state: 'Odisha', stateCode: 'OD', pickupInfo: 'Marine Drive & Railway Station Hub' },

  // Bihar
  { slug: 'patna', name: 'Patna', state: 'Bihar', stateCode: 'BR', pickupInfo: 'PAT Airport & Boring Road Hub' },
  { slug: 'gaya', name: 'Gaya', state: 'Bihar', stateCode: 'BR', pickupInfo: 'GAY Airport & Station Road Hub' },
  { slug: 'muzaffarpur', name: 'Muzaffarpur', state: 'Bihar', stateCode: 'BR', pickupInfo: 'Mithanpura & Motijheel Hub' },

  // Punjab + Chandigarh UT (Chandigarh stored once under CH)
  { slug: 'amritsar', name: 'Amritsar', state: 'Punjab', stateCode: 'PB', pickupInfo: 'ATQ Airport & Ranjit Avenue Hub' },
  { slug: 'ludhiana', name: 'Ludhiana', state: 'Punjab', stateCode: 'PB', pickupInfo: 'Ferozepur Road & Sarabha Nagar Hub' },
  { slug: 'jalandhar', name: 'Jalandhar', state: 'Punjab', stateCode: 'PB', pickupInfo: 'Model Town & Bus Stand Hub' },
  { slug: 'chandigarh', name: 'Chandigarh', state: 'Chandigarh', stateCode: 'CH', pickupInfo: 'IXC Airport & Sector 17 Plaza Hub' },

  // Haryana (includes Gurugram & Faridabad canonically once, tagged Delhi NCR)
  { slug: 'gurugram', name: 'Gurugram', state: 'Haryana', stateCode: 'HR', regionTag: 'Delhi NCR', pickupInfo: 'CyberHub & MG Road Metro Hub', popular: true },
  { slug: 'faridabad', name: 'Faridabad', state: 'Haryana', stateCode: 'HR', regionTag: 'Delhi NCR', pickupInfo: 'Sector 15 & NH-19 Hub' },
  { slug: 'karnal', name: 'Karnal', state: 'Haryana', stateCode: 'HR', pickupInfo: 'Sector 12 & GT Road Hub' },
  { slug: 'panipat', name: 'Panipat', state: 'Haryana', stateCode: 'HR', pickupInfo: 'Model Town & GT Road Hub' },

  // Assam
  { slug: 'guwahati', name: 'Guwahati', state: 'Assam', stateCode: 'AS', pickupInfo: 'GAU Airport & GS Road Hub' },
  { slug: 'dibrugarh', name: 'Dibrugarh', state: 'Assam', stateCode: 'AS', pickupInfo: 'DIB Airport & Chowkidinghee Hub' },

  // Jharkhand
  { slug: 'ranchi', name: 'Ranchi', state: 'Jharkhand', stateCode: 'JH', pickupInfo: 'IXR Airport & Lalpur Hub' },
  { slug: 'jamshedpur', name: 'Jamshedpur', state: 'Jharkhand', stateCode: 'JH', pickupInfo: 'Bistupur & Sakchi Hub' },

  // Chhattisgarh
  { slug: 'raipur', name: 'Raipur', state: 'Chhattisgarh', stateCode: 'CG', pickupInfo: 'RPR Airport & Pandri Hub' },
  { slug: 'bilaspur', name: 'Bilaspur', state: 'Chhattisgarh', stateCode: 'CG', pickupInfo: 'Link Road & Vyapar Vihar Hub' },

  // Uttarakhand
  { slug: 'dehradun', name: 'Dehradun', state: 'Uttarakhand', stateCode: 'UK', pickupInfo: 'DED Jolly Grant Airport & Rajpur Road Hub' },
  { slug: 'rishikesh', name: 'Rishikesh', state: 'Uttarakhand', stateCode: 'UK', pickupInfo: 'Tapovan & AIIMS Road Hub' },
  { slug: 'haridwar', name: 'Haridwar', state: 'Uttarakhand', stateCode: 'UK', pickupInfo: 'Ranipur More & Jwalapur Hub' },

  // Himachal Pradesh
  { slug: 'shimla', name: 'Shimla', state: 'Himachal Pradesh', stateCode: 'HP', pickupInfo: 'Cart Road & Tutikandi Hub' },
  { slug: 'manali', name: 'Manali', state: 'Himachal Pradesh', stateCode: 'HP', pickupInfo: 'KUU Bhuntar Airport & Mall Road Hub' },
  { slug: 'dharamshala', name: 'Dharamshala', state: 'Himachal Pradesh', stateCode: 'HP', pickupInfo: 'DHM Gaggal Airport & McLeod Ganj Hub' },

  // Jammu and Kashmir
  { slug: 'srinagar', name: 'Srinagar', state: 'Jammu and Kashmir', stateCode: 'JK', pickupInfo: 'SXR Airport & Residency Road Hub' },
  { slug: 'jammu', name: 'Jammu', state: 'Jammu and Kashmir', stateCode: 'JK', pickupInfo: 'IXJ Airport & Gandhi Nagar Hub' },

  // Goa
  { slug: 'panaji', name: 'Panaji', state: 'Goa', stateCode: 'GA', pickupInfo: 'Mopa / GOX Shuttle & Miramar Hub', popular: true },
  { slug: 'margao', name: 'Margao', state: 'Goa', stateCode: 'GA', pickupInfo: 'Madgaon Junction & Colva Road Hub' },
  { slug: 'vasco-da-gama', name: 'Vasco da Gama', state: 'Goa', stateCode: 'GA', pickupInfo: 'GOI Dabolim Airport Hub' },

  // Other Union Territories
  { slug: 'puducherry', name: 'Puducherry', state: 'Puducherry', stateCode: 'PY', pickupInfo: 'PNY Airport & White Town Hub' },
  { slug: 'port-blair', name: 'Port Blair', state: 'Andaman and Nicobar Islands', stateCode: 'AN', pickupInfo: 'IXZ Airport & Aberdeen Bazaar Hub' },
  { slug: 'leh', name: 'Leh', state: 'Ladakh', stateCode: 'LA', pickupInfo: 'IXL Airport & Fort Road Hub' },
  { slug: 'silvassa', name: 'Silvassa', state: 'Dadra and Nagar Haveli and Daman and Diu', stateCode: 'DN', pickupInfo: 'Vapi Link Road & Tokarkhada Hub' },
];

export function buildIndianCitySeeds(): CityHub[] {
  return CITY_CATALOGUE.map((entry) => ({
    id: `city-${entry.slug}`,
    name: entry.name,
    state: entry.state,
    stateCode: entry.stateCode,
    regionTag: entry.regionTag,
    countryCode: 'IN',
    country: 'India',
    timezone: 'Asia/Kolkata',
    status: 'active',
    pickupInfo: entry.pickupInfo,
    popular: Boolean(entry.popular),
  }));
}

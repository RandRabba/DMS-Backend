# Local setup: Firebase configuration and licensed data

Files that hold Firebase API keys are **not committed**. Each has a committed template with
`YOUR_FIREBASE_API_KEY` in place of the key.

## Firebase configuration files

| File to create (ignored by git) | Template |
|---|---|
| `patient_interface/lib/firebase_options.dart` | `patient_interface/lib/firebase_options.dart.example` |
| `patient_interface/android/app/google-services.json` | `patient_interface/android/app/google-services.example.json` |
| `caregiver_app/lib/firebase_options.dart` | `caregiver_app/lib/firebase_options.dart.example` |
| `caregiver_app/android/app/google-services.json` | `caregiver_app/android/app/google-services.example.json` |
| `doctor_dashboard/js/config.js` | `doctor_dashboard/js/config.example.js` |
| `sensor_simulator/firebase-config.js` | `sensor_simulator/firebase-config.example.js` |

To create them:
1. Copy each template to the file name in the left column.
2. Replace `YOUR_FIREBASE_API_KEY` with the key from the Firebase console (Project settings → Your apps), or regenerate the Flutter files with `flutterfire configure`.

## Backend secrets

Copy `backend/.env.example` to `backend/.env` and fill in the values. Never commit `.env`.

## Licensed data

The Bahrain Food Composition Table (`backend/data/bahrain_food_database.json`) is not distributed. It needs the Ministry of Health's written permission.

Place the licensed file there locally to run the Bahrain nutrition and meal-analysis tests.

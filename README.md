# Heimweg
Node.js 22 oder neuer. Im Projektordner npm ci und npm start ausführen.
Für zwei Handys einen einzelnen dauerhaft laufenden Node-Webdienst mit HTTPS und WebSocket-Weiterleitung auf PORT (Standard 3000) verwenden. Keine statische Website. Kein Login eingebaut. Wer den Einladungslink besitzt, kann einen freien Platz einnehmen. Pro Weg neue Sitzung starten und Link nur privat teilen.

Beide Handys im Vordergrund lassen, GPS erlauben, Medienton prüfen und SOS vorab testen. Bei Netzverlust kann der Alarm ausbleiben. Es gibt keine Hintergrundzustellung, keine automatische Wiederholung und keinen Anruf bei Rettungsdiensten. GPS und daraus geschätztes Tempo können ungenau sein. Nach 20 Sekunden ohne aktuelle Messung verschwindet die Markierung. OpenStreetMap erhält IP und abgerufene Kartenausschnitte. Der Server leitet verschlüsselte Nachrichten ohne Standortverlauf weiter.

Optionaler Test mit Python Playwright und Chromium unter /usr/bin/chromium bei laufendem Server auf Port 3000 über python test.py.

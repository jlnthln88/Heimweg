# Heimweg
Node.js 22 oder neuer. Im Projektordner npm ci und npm start ausführen.
Für zwei Handys einen einzelnen dauerhaft laufenden Node-Webdienst mit HTTPS und WebSocket-Weiterleitung auf PORT (Standard 3000) verwenden. Keine statische Website. Kein Login eingebaut. Wer den Einladungslink besitzt, kann einen freien Platz einnehmen. Pro Weg neue Sitzung starten und Link nur privat teilen.

Beide Handys im Vordergrund lassen, GPS erlauben, Medienton prüfen und SOS vorab testen. Bei Netzverlust kann der Alarm ausbleiben. Es gibt keine Hintergrundzustellung, keine automatische Wiederholung und keinen Anruf bei Rettungsdiensten. GPS und daraus geschätztes Tempo können ungenau sein. Nach 20 Sekunden ohne aktuelle Messung verschwindet die Markierung. OpenStreetMap erhält IP und abgerufene Kartenausschnitte. Der Server leitet verschlüsselte Nachrichten ohne Standortverlauf weiter.

## Bildschirm und Akku

Die App beim Teilen im Vordergrund lassen und den Bildschirm nicht sperren. Unterstützte Browser übermitteln den Akkustand und den Ladestatus beim Verbinden und danach bei Änderungen über dieselbe verschlüsselte Verbindung. Fehlt diese Browserfunktion, etwa auf iPhones, kannst du über „Akku angeben“ freiwillig einen Prozentwert für die Sitzung teilen. Die Uhrzeit neben „Manuell“ zeigt, wann der Wert eingegeben wurde. Antippen zum Aktualisieren oder Löschen. Die App speichert keine Akkudaten über den Heimweg hinaus.

## Walkie-Talkie

Nach der Kopplung die Taste „Zum Sprechen halten“ gedrückt halten. Beim ersten Mal das Mikrofon erlauben und bei Bedarf erneut drücken. Sobald „Du sprichst …“ erscheint, wird der Ton live übertragen. Loslassen, Verlassen der App, Verbindungsabbruch und SOS beenden die Aufnahme. Nach spätestens 60 Sekunden muss die Taste erneut gedrückt werden. Das Zuhören benötigt keine Mikrofonfreigabe.

Beide Seiten brauchen eine aktuelle App-Version und eine aktive Internetverbindung. Die Übertragung verwendet Web Audio, AudioWorklet und verschlüsselte WebSocket-Pakete mit 24 ms Mono-Ton pro Paket. Die App speichert keine Sprachaufnahmen. Ein schlechter Empfang kann Ton verzögern oder ausfallen lassen. Die Sprech-Anzeige ist keine Empfangsbestätigung.

## Test

Optionaler Test mit Python Playwright und Chromium unter /usr/bin/chromium bei laufendem Server auf Port 3000 über python test.py.

Der Test verwendet simulierte Positionen und einen künstlichen Mikrofonton in zwei getrennten Browserprofilen. Für den Test einer veröffentlichten Version die Umgebungsvariable HEIMWEG_TEST_URL auf die gewünschte HTTPS-Adresse setzen.

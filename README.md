# Heimweg
Node.js 22 oder neuer. Im Projektordner npm ci und npm start ausführen.
Für zwei Handys einen einzelnen dauerhaft laufenden Node-Webdienst mit HTTPS und WebSocket-Weiterleitung auf PORT (Standard 3000) verwenden. Keine statische Website. Kein Login eingebaut. Wer den Einladungslink besitzt, kann einen freien Platz einnehmen. Pro Weg neue Sitzung starten und Link nur privat teilen.

Auf beiden Handys die App im Vordergrund lassen, GPS erlauben und den Medienton einschalten. Bei Netzverlust kann der Alarm ausbleiben. Es gibt keine Hintergrundzustellung, keinen automatischen erneuten Versand und keinen Anruf bei Rettungsdiensten. GPS und daraus geschätztes Tempo können ungenau sein. Nach 20 Sekunden ohne aktuelle Messung verschwindet die Markierung. OpenStreetMap erhält IP und abgerufene Kartenausschnitte. Der Server leitet verschlüsselte Nachrichten ohne Standortverlauf weiter.

## SOS-Ton

Der Beitritt bereitet die Tonwiedergabe automatisch vor. Der separate Tontest ist optional. Bei einem eingehenden SOS spielt die App den Radarton über den Medienkanal mit voller App-Lautstärke bis zur Bestätigung ab. Bei einem erkennbaren Wiedergabefehler versucht sie Web Audio. Scheitert auch das, erscheint im SOS-Fenster eine Taste zum erneuten Starten. Die andere Seite erhält bei aktiver Verbindung einen Hinweis.

Die App kann weder die Medienlautstärke des Handys ändern noch die Tonausgabe über den Lautsprecher erzwingen. Auch bei laufender Wiedergabe kann der Ton unhörbar bleiben, etwa bei Medienlautstärke null, angeschlossenen Kopfhörern oder Bluetooth-Ausgabe. Die Empfangsmeldung bestätigt nur den Eingang auf dem anderen Gerät. Erst „SOS persönlich bestätigt“ zeigt, dass die Bestätigungstaste gedrückt wurde.

## Nachtansicht und SOS-Licht

Die Oberfläche und die Karte sind dauerhaft dunkel. Die Standortmarkierungen behalten ihre Farben.

Mit „SOS-Licht testen“ kannst du die rückseitige LED für drei Sekunden einschalten. Der Test sendet keinen Alarm. Der Browser kann eine Kamerafreigabe anfordern. Die App verwendet nur die Lichtsteuerung der Rückkamera. Sie speichert oder überträgt keine Bilder.

Wenn du SOS auslöst, versucht dein eigenes Handy zusätzlich zum Versand des Alarms, das Kameralicht für 60 Sekunden einzuschalten. Über „Licht ausschalten“ kannst du es vorher beenden. Auch beim Verlassen der App oder Beenden der Freigabe wird die Kamera freigegeben. Ein eingehender Alarm aktiviert keine Kamera. Die Unterstützung hängt von Gerät, Browser und Berechtigung ab. Ohne Verbindung kann das Licht lokal funktionieren, während der Alarm das andere Handy nicht erreicht. Prüfe deshalb immer die Empfangsbestätigung.

## Bildschirm und Akku

Die App beim Teilen im Vordergrund lassen und den Bildschirm nicht sperren. Unterstützte Browser übermitteln den Akkustand und den Ladestatus beim Verbinden und danach bei Änderungen über dieselbe verschlüsselte Verbindung. Fehlt diese Browserfunktion, etwa auf iPhones, kannst du über „Akku angeben“ freiwillig einen Prozentwert für die Sitzung teilen. Die Uhrzeit neben „Manuell“ zeigt, wann der Wert eingegeben wurde. Antippen zum Aktualisieren oder Löschen. Die App speichert keine Akkudaten über den Heimweg hinaus.

## Walkie-Talkie

Nach der Kopplung die Taste „Zum Sprechen halten“ gedrückt halten. Beim ersten Mal das Mikrofon erlauben und bei Bedarf erneut drücken. Sobald „Du sprichst …“ erscheint, wird der Ton live übertragen. Loslassen, Verlassen der App, Verbindungsabbruch und SOS beenden die Aufnahme. Nach spätestens 60 Sekunden muss die Taste erneut gedrückt werden. Das Zuhören benötigt keine Mikrofonfreigabe.

Beide Seiten brauchen eine aktuelle App-Version und eine aktive Internetverbindung. Die Übertragung verwendet Web Audio, AudioWorklet und verschlüsselte WebSocket-Pakete mit 24 ms Mono-Ton pro Paket. Die App speichert keine Sprachaufnahmen. Ein schlechter Empfang kann Ton verzögern oder ausfallen lassen. Die Sprech-Anzeige ist keine Empfangsbestätigung.

## Test

Optionaler Test mit Python Playwright und Chromium unter /usr/bin/chromium bei laufendem Server auf Port 3000 über python test.py.

Der Test verwendet simulierte Positionen, einen künstlichen Mikrofonton und eine simulierte Kamera in zwei getrennten Browserprofilen. Für den Test einer veröffentlichten Version die Umgebungsvariable HEIMWEG_TEST_URL auf die gewünschte HTTPS-Adresse setzen.

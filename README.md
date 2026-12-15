# Heimweg
Node.js 22 oder neuer. Im Projektordner npm ci und npm start ausführen.
Für zwei Handys einen einzelnen dauerhaft laufenden Node-Webdienst mit HTTPS und WebSocket-Weiterleitung auf PORT (Standard 3000) verwenden. Keine statische Website. Kein Login eingebaut. Wer den Einladungslink besitzt, kann einen freien Platz einnehmen. Pro Weg neue Sitzung starten und Link nur privat teilen.

Auf beiden Handys die App im Vordergrund lassen, GPS erlauben und den Medienton einschalten. Bei Netzverlust kann der Alarm ausbleiben. Es gibt keine Hintergrundzustellung, keinen automatischen erneuten Versand und keinen Anruf bei Rettungsdiensten. GPS und daraus geschätztes Tempo können ungenau sein. Nach 20 Sekunden ohne aktuelle Messung verschwindet die Markierung. OpenStreetMap erhält IP und abgerufene Kartenausschnitte. Der Server leitet verschlüsselte Nachrichten ohne Standortverlauf weiter.

## SOS-Ton

Beim Starten, Beitreten oder Wiederverbinden spielt die App keinen Ton ab. Der Tontest ist freiwillig. Bei einem eingehenden SOS spielt die App den Radarton mit voller App-Lautstärke bis zur Bestätigung ab. Auf unterstützten Geräten vibriert das Handy zusätzlich alle drei Sekunden. Blockiert der Browser die Wiedergabe oder bleibt sie hängen, versucht die App denselben Ton über Web Audio abzuspielen. Scheitert auch das, erscheint im SOS-Fenster eine Taste zum erneuten Starten. Die andere Seite erhält bei aktiver Verbindung einen Hinweis.

Unter „Tonausgabe“ kannst du den Ausgang wählen, falls dein Browser das unterstützt. Die App kann weder die Medienlautstärke des Handys ändern noch die Tonausgabe über den Lautsprecher erzwingen. Auch bei laufender Wiedergabe kann der Ton unhörbar bleiben, etwa bei Medienlautstärke null, angeschlossenen Kopfhörern oder Bluetooth-Ausgabe. Die Empfangsmeldung bestätigt nur den Eingang auf dem anderen Gerät. Erst „SOS persönlich bestätigt“ zeigt, dass die Bestätigungstaste gedrückt wurde.

## Anruf simulieren

Auf der Startseite und während der Standortfreigabe kannst du „Anruf simulieren“ antippen. Halte die App im Vordergrund und das Handy entsperrt. Nach sieben Sekunden klingelt dein Handy und zeigt „Zuhause“ als Anrufer an. Während des Countdowns kannst du abbrechen. Danach kannst du ablehnen oder annehmen. Nach dem Annehmen läuft die Gesprächsdauer, bis du auflegst. Ohne Antwort endet das Klingeln nach 30 Sekunden.

Die Simulation läuft nur auf deinem Handy. Sie baut keine Telefonverbindung auf, greift nicht auf das Mikrofon zu und pausiert das Walkie-Talkie ab dem Klingeln. Der Standort wird während einer aktiven Freigabe weiter geteilt. Ein echtes SOS beendet die Simulation sofort. Wenn du die App verlässt, endet die Simulation ebenfalls.

## Nachtansicht und SOS-Licht

Die Oberfläche und die Karte sind dauerhaft dunkel. Die Standortmarkierungen behalten ihre Farben.

Mit „SOS-Licht testen“ kannst du die rückseitige LED für drei Sekunden einschalten. Der Test sendet keinen Alarm. Der Browser kann eine Kamerafreigabe anfordern. Die App verwendet nur die Lichtsteuerung der Rückkamera. Sie speichert oder überträgt keine Bilder.

Wenn du SOS auslöst, versucht dein eigenes Handy zusätzlich zum Versand des Alarms, das Kameralicht für 60 Sekunden einzuschalten. Über „Licht ausschalten“ kannst du es vorher beenden. Auch beim Verlassen der App oder Beenden der Freigabe wird die Kamera freigegeben. Ein eingehender Alarm aktiviert keine Kamera. Die Unterstützung hängt von Gerät, Browser und Berechtigung ab. Ohne Verbindung kann das Licht lokal funktionieren, während der Alarm das andere Handy nicht erreicht. Prüfe deshalb immer die Empfangsbestätigung.

## Bildschirm und Akku

Die App beim Teilen im Vordergrund lassen und den Bildschirm nicht sperren. Unterstützte Browser übermitteln den Akkustand und den Ladestatus beim Verbinden und danach bei Änderungen über dieselbe verschlüsselte Verbindung. Fehlt diese Browserfunktion, etwa auf iPhones, kannst du über „Akku angeben“ freiwillig einen Prozentwert für die Sitzung teilen. Die Uhrzeit neben „Manuell“ zeigt, wann der Wert eingegeben wurde. Antippen zum Aktualisieren oder Löschen. Die App speichert keine Akkudaten über den Heimweg hinaus.

## Walkie-Talkie

Nach der Kopplung die Taste „Zum Sprechen halten“ gedrückt halten. Beim ersten Mal das Mikrofon erlauben und bei Bedarf erneut drücken. Sobald „Du sprichst …“ erscheint, wird der Ton live übertragen. Loslassen, Verlassen der App, Verbindungsabbruch und SOS beenden die Aufnahme. Nach spätestens 60 Sekunden muss die Taste erneut gedrückt werden. Das Zuhören benötigt keine Mikrofonfreigabe.

Beide Seiten brauchen eine aktuelle App-Version und eine aktive Internetverbindung. Die Übertragung verwendet Web Audio und verschlüsselte WebSocket-Pakete mit 24 ms Mono-Ton pro Paket. Falls AudioWorklet ausfällt, versucht die App die Aufnahme über ScriptProcessorNode. Die App speichert keine Sprachaufnahmen. Ein schlechter Empfang kann Ton verzögern oder ausfallen lassen. „Sprachton beim Gegenüber angekommen“ bestätigt, dass die andere App mindestens ein Paket mit hörbarem Signal empfangen, entschlüsselt und zur Wiedergabe eingeplant hat. Ob die Person dich gehört hat, kann die App nicht prüfen.

## Test

Optionaler Test mit Python Playwright und Chromium unter /usr/bin/chromium bei laufendem Server auf Port 3000 über python test.py.

Der Test verwendet simulierte Positionen, einen künstlichen Mikrofonton und eine simulierte Kamera in zwei getrennten Browserprofilen. Für den Test einer veröffentlichten Version die Umgebungsvariable HEIMWEG_TEST_URL auf die gewünschte HTTPS-Adresse setzen.

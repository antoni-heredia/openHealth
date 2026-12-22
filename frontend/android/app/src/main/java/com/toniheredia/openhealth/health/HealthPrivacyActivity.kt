package com.toniheredia.openhealth.health

import android.app.Activity
import android.os.Bundle
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** What Health Connect shows when someone asks what the app does with health data (Android requires it). */
class HealthPrivacyActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val es = resources.configuration.locales[0].language == "es"
        val lines = if (es) listOf(
            "Tus datos de salud",
            "openHealth lee de Health Connect tu peso, grasa corporal, tensión, pulso en reposo y saturación de oxígeno, tus sesiones de entreno (con su energía, distancia, desnivel y frecuencia cardiaca) y tus pasos de cada día, y guarda allí lo que leen tu báscula y tu tensiómetro.",
            "Lo que lee se guarda en el móvil o, si lo conectas, en tu propio servidor de openHealth. No va a ningún otro sitio.",
            "Lo que guarda (peso, grasa corporal y tensión) es para que las demás apps de salud que tú autorices lo vean, como openGym.",
            "Puedes quitar los permisos o borrar lo guardado desde los ajustes de Health Connect.",
        ) else listOf(
            "Your health data",
            "openHealth reads your weight, body fat, blood pressure, resting heart rate and oxygen saturation from Health Connect, your training sessions (with their energy, distance, climb and heart rate) and each day's steps, and saves there what your scale and blood-pressure monitor read.",
            "What it reads stays on the phone or, if you connect one, on your own openHealth server. It goes nowhere else.",
            "What it saves (weight, body fat and blood pressure) is for the other health apps you allow to see, such as openGym.",
            "You can remove the permissions or delete what was saved in Health Connect's settings.",
        )
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(56, 96, 56, 56) }
        lines.forEachIndexed { i, s ->
            box.addView(TextView(this).apply { text = s; textSize = if (i == 0) 26f else 17f; setPadding(0, 0, 0, 36) })
        }
        setContentView(ScrollView(this).apply { addView(box, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)) })
    }
}
